import crypto from "crypto";
import { generateVAPIDKeys, sendNotification, type PushSubscription } from "web-push";
import type { LiveDeal } from "@/lib/channels";
import { getLiveRedis } from "@/lib/liveRedis";

// Notifications that reach a phone or computer with the page closed (Web
// Push). The signing keys are made on first use and kept in the database, so
// there is nothing to set up.
const KEYS_KEY = "live-push:keys";
const SUBSCRIPTIONS_KEY = "live-push:subscriptions";
const MAX_SEPARATE_ALERTS = 3;
const TTL_SECONDS = 30 * 60; // a deal alert that arrives later than this is noise

// Subscriptions are addresses this server will post to, so only the real
// browser push services are accepted.
const PUSH_HOSTS = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

type Keys = { publicKey: string; privateKey: string };

function requireRedis() {
  const redis = getLiveRedis();
  if (!redis) throw new Error("Phone alerts need the Upstash database, which isn't connected.");
  return redis;
}

async function getKeys(): Promise<Keys> {
  const redis = requireRedis();
  const existing = await redis.get<Keys>(KEYS_KEY);
  if (existing) return existing;
  await redis.set(KEYS_KEY, generateVAPIDKeys(), { nx: true });
  return (await redis.get<Keys>(KEYS_KEY))!; // another request may have won the race
}

export async function getPublicKey(): Promise<string> {
  return (await getKeys()).publicKey;
}

export function isValidSubscription(value: unknown): value is PushSubscription {
  const sub = value as PushSubscription | null;
  if (typeof sub?.endpoint !== "string" || typeof sub.keys?.p256dh !== "string" || typeof sub.keys?.auth !== "string") return false;
  try {
    const url = new URL(sub.endpoint);
    return url.protocol === "https:" && PUSH_HOSTS.test(url.hostname);
  } catch {
    return false;
  }
}

const fieldFor = (endpoint: string) => crypto.createHash("sha256").update(endpoint).digest("hex").slice(0, 32);

export async function saveSubscription(sub: PushSubscription): Promise<void> {
  await requireRedis().hset(SUBSCRIPTIONS_KEY, { [fieldFor(sub.endpoint)]: { endpoint: sub.endpoint, keys: sub.keys } });
}

export async function removeSubscription(endpoint: string): Promise<void> {
  await requireRedis().hdel(SUBSCRIPTIONS_KEY, fieldFor(endpoint));
}

export type PushMessage = { title: string; body: string; url: string; tag: string };

async function send(sub: PushSubscription, keys: Keys, messages: PushMessage[]): Promise<void> {
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? "deal-finder-delta.vercel.app";
  for (const message of messages) {
    try {
      await sendNotification(sub, JSON.stringify(message), {
        vapidDetails: { subject: `https://${host}`, ...keys },
        TTL: TTL_SECONDS,
        urgency: "high",
        timeout: 8_000,
      });
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status !== 404 && status !== 410) throw err;
      await removeSubscription(sub.endpoint); // alerts were turned off on that device
      return;
    }
  }
}

export async function sendTest(sub: PushSubscription): Promise<void> {
  await send(sub, await getKeys(), [
    { title: "Alerts are working", body: "New flips and price errors will show up like this.", url: "/live", tag: "test" },
  ]);
}

function toMessage(deal: LiveDeal): PushMessage {
  const price = deal.price ? `$${deal.price.toFixed(2)}` : null;
  const profit = deal.flip?.isFlip ? deal.flip.estimatedProfitDollars : null;
  const title = profit != null ? `Possible flip: about $${Math.round(profit)} profit` : "Posted as a price error";
  return { title: price ? `${title} (${price})` : title, body: deal.title, url: deal.link, tag: deal.id };
}

/** Never throws: a failed alert must not lose the refreshed deals. */
export async function sendDealAlerts(deals: LiveDeal[]): Promise<void> {
  if (deals.length === 0) return;
  try {
    const redis = getLiveRedis();
    const subs = Object.values((await redis?.hgetall<Record<string, PushSubscription>>(SUBSCRIPTIONS_KEY)) ?? {});
    if (subs.length === 0) return;
    const messages = deals.slice(0, MAX_SEPARATE_ALERTS).map(toMessage);
    const extra = deals.length - messages.length;
    if (extra > 0) messages.push({ title: `${extra} more new ${extra === 1 ? "deal" : "deals"}`, body: "Open Live deals to see them.", url: "/live", tag: "more" });
    const keys = await getKeys();
    const settled = await Promise.allSettled(subs.map((s) => send(s, keys, messages)));
    for (const r of settled) if (r.status === "rejected") console.error("Push alert failed:", (r.reason as Error).message);
  } catch (err) {
    console.error("Push alerts failed:", (err as Error).message);
  }
}
