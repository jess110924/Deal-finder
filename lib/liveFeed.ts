import { gunzipSync, gzipSync } from "zlib";
import { aggregateDeals, type SourceResult } from "@/lib/aggregate";
import { isLikelyPriceError, isReportedPriceError, isSocial, topicFor, type LiveDeal } from "@/lib/channels";
import { mapWithConcurrency } from "@/lib/concurrency";
import { canCheckFlip, checkFlip, productQuery } from "@/lib/flipCheck";
import { sendDealAlerts } from "@/lib/livePush";
import { getLiveRedis } from "@/lib/liveRedis";
import * as x from "@/lib/sources/x";
import { isStackableDeal } from "@/lib/stackable";
import type { Deal } from "@/lib/types";

export type LiveSnapshot = {
  fetchedAt: string;
  deals: LiveDeal[];
  results: SourceResult[];
  // Why eBay checks aren't running, if they aren't.
  flipError: string | null;
  x?: x.XState;
};

export const LIVE_REFRESH_MS = 5 * 60_000;
// Slightly under the page's 5 minutes, so its timer never lands just
// before the snapshot expires and waits a whole extra round.
const SNAPSHOT_MAX_AGE_MS = LIVE_REFRESH_MS - 20_000;
const MANUAL_REFRESH_MIN_AGE_MS = 60_000;

const SNAPSHOT_KEY = "live-feed:v2";
const TIMER_KEY = "live-feed:timer-at";
const LOCK_KEY = "live-feed:lock";
const LOCK_SECONDS = 55;

const KEEP_HOURS = 48;
const MAX_DEALS = 500;
const MAX_DESCRIPTION = 220;
const FLIP_CHECKS_PER_REFRESH = 12;
const FLIP_CHECK_CONCURRENCY = 6;
const ALERT_MAX_AGE_MS = 60 * 60_000;

// Re-read on every refresh. Everything else keeps its own longer cache:
// the merged keyword searches are 17 requests between them, and Keepa is
// metered.
const FAST_SOURCES = new Set([
  "freebies",
  "frontpage",
  "bluesky",
  "hip2save",
  "glitchndealz",
  "spoofee",
  "edealinfo",
  "gottadeal",
  "freestufffinder",
  "livingrich",
  "moneysavingmom",
  "hot-deals",
  "dansdeals",
  "dealnews",
  "9to5toys",
  "bensbargains",
  "target",
  "walmart",
  "electronics",
  "video-games",
]);

let memorySnapshot: LiveSnapshot | null = null;
let inFlight: Promise<LiveSnapshot> | null = null;

// Compressed because the free database plan allows 10 GB of traffic a month
// and this is read and written around the clock.
const pack = (s: LiveSnapshot) => `gz:${gzipSync(JSON.stringify(s)).toString("base64")}`;
const unpack = (raw: string) => JSON.parse(gunzipSync(Buffer.from(raw.slice(3), "base64")).toString()) as LiveSnapshot;

async function readSnapshot(): Promise<LiveSnapshot | null> {
  const db = getLiveRedis();
  if (!db) return memorySnapshot;
  try {
    const raw = await db.get<string>(SNAPSHOT_KEY);
    return raw ? unpack(raw) : memorySnapshot;
  } catch {
    return memorySnapshot; // the feed still works without the database
  }
}

async function writeSnapshot(snapshot: LiveSnapshot): Promise<void> {
  memorySnapshot = snapshot;
  try {
    await getLiveRedis()?.set(SNAPSHOT_KEY, pack(snapshot), { ex: KEEP_HOURS * 3600 });
  } catch {
    // Kept in memory; the next refresh tries again.
  }
}

/** False only when another server instance is already refreshing. */
async function takeLock(): Promise<boolean> {
  try {
    const db = getLiveRedis();
    return !db || (await db.set(LOCK_KEY, 1, { nx: true, ex: LOCK_SECONDS })) === "OK";
  } catch {
    return true;
  }
}

async function releaseLock(): Promise<void> {
  try {
    await getLiveRedis()?.del(LOCK_KEY);
  } catch {
    // It expires on its own.
  }
}

const LIST_PRICE_PATTERN =
  /\b(?:reg(?:ular(?:ly)?)?|orig(?:inal(?:ly)?)?|was|list(?: price)?|retail(?:s)?(?: price)?|msrp|normally|usually)\.?:?\s*(?:for\s*)?\$(\d[\d,]*(?:\.\d+)?)/i;

const STATED_DISCOUNT_PATTERN = /(?<!\b(?:up to|extra|additional)\s)\b(\d{1,2})%\s*(?:off|below)\b/i;

/** RSS deals have no usual price or discount field; use what the post states. */
export function withStatedDiscount(deal: Deal): Deal {
  if (!deal.price || deal.originalPrice != null || deal.discountPercent != null) return deal;
  const match = LIST_PRICE_PATTERN.exec(deal.title) ?? LIST_PRICE_PATTERN.exec(deal.description ?? "");
  const originalPrice = match ? Number(match[1].replace(/,/g, "")) : NaN;
  if (!(originalPrice > deal.price)) {
    const stated = STATED_DISCOUNT_PATTERN.exec(deal.title);
    return stated ? { ...deal, discountPercent: Number(stated[1]) } : deal;
  }
  return { ...deal, originalPrice, discountPercent: Math.round((1 - deal.price / originalPrice) * 100) };
}

export function mergeDeals(previous: LiveDeal[], incoming: Deal[], now: Date): LiveDeal[] {
  const previousById = new Map(previous.map((d) => [d.id, d]));
  const incomingIds = new Set(incoming.map((d) => d.id));
  const cutoff = now.getTime() - KEEP_HOURS * 3600_000;

  const current = incoming.map((raw): LiveDeal => {
    const deal = withStatedDiscount(raw);
    const known = previousById.get(deal.id);
    previousById.delete(deal.id);
    const samePrice = known?.price === deal.price;
    return {
      ...deal,
      description: deal.description?.replace(/\*/g, "").slice(0, MAX_DESCRIPTION) ?? null, // Slickdeals marks bold with *
      topic: topicFor(deal),
      isLikelyPriceError: isLikelyPriceError(deal),
      // A changed price is news, so it is posted again.
      firstSeenAt: known && samePrice ? known.firstSeenAt : now.toISOString(),
      flip: samePrice ? known?.flip : undefined,
      alerted: samePrice ? known?.alerted : undefined,
    };
  });

  // Accounts repost the same restock or sale; only the newest copy is kept.
  const newest = new Map<string, string>();
  const keyOf = (d: LiveDeal) => `${d.source}|${d.creator}|${d.title}|${d.price}`;
  const merged = [...current, ...previousById.values()];
  for (const d of merged) {
    if (isSocial(d) && (d.pubDate ?? "") > (newest.get(keyOf(d)) ?? "")) newest.set(keyOf(d), d.pubDate!);
  }

  return merged
    .filter((d) => !isSocial(d) || !d.pubDate || newest.get(keyOf(d)) === d.pubDate)
    // An undated deal still in its feed stays: dropping it by age would make
    // the next refresh post it again as new.
    .filter((d) => (d.pubDate || !incomingIds.has(d.id) ? new Date(d.pubDate ?? d.firstSeenAt).getTime() > cutoff : true))
    .sort(
      (a, b) =>
        b.firstSeenAt.localeCompare(a.firstSeenAt) || (b.pubDate ?? "").localeCompare(a.pubDate ?? "")
    )
    .slice(0, MAX_DEALS);
}

async function addFlipChecks(deals: LiveDeal[]): Promise<string | null> {
  const toCheck = deals.filter((d) => !d.flip && canCheckFlip(d)).slice(0, FLIP_CHECKS_PER_REFRESH);
  let error: string | null = null;
  await mapWithConcurrency(toCheck, FLIP_CHECK_CONCURRENCY, async (deal) => {
    if (error) return; // eBay is down or refusing; don't keep hitting it
    try {
      deal.flip = await checkFlip(deal);
    } catch (err) {
      error = (err as Error).message;
    }
  });
  return error;
}

// Kept apart from the snapshot: the scheduler may call when the deals are
// already fresh, and that still shows it is running.
export async function recordTimerRun(): Promise<void> {
  await getLiveRedis()?.set(TIMER_KEY, new Date().toISOString()).catch(() => {});
}

export async function lastTimerRun(): Promise<string | null> {
  return (await getLiveRedis()?.get<string>(TIMER_KEY).catch(() => null)) ?? null;
}

/** New flips and posted price errors nobody has been alerted to yet. Marks them as it goes. */
export function takeAlerts(deals: LiveDeal[], now: Date): LiveDeal[] {
  // Bots repost the same restock all day; one alert per product and price.
  const keyOf = (d: LiveDeal) => `${productQuery(d.title).toLowerCase()}|${d.price}`;
  const sent = new Set(deals.filter((d) => d.alerted).map(keyOf));
  const fresh: LiveDeal[] = [];
  for (const deal of deals) {
    const isSolidFlip = deal.flip?.isFlip && !deal.flip.needsMatchCheck;
    if (deal.alerted || !(isSolidFlip || isReportedPriceError(deal))) continue;
    deal.alerted = true;
    const postedAt = new Date(deal.pubDate ?? deal.firstSeenAt).getTime();
    if (now.getTime() - postedAt > ALERT_MAX_AGE_MS || sent.has(keyOf(deal))) continue;
    sent.add(keyOf(deal));
    fresh.push(deal);
  }
  return fresh;
}

async function readX(previous: x.XState | undefined): Promise<{ deals: Deal[]; result: SourceResult[]; state?: x.XState }> {
  // Without the database there is nowhere to keep the spending count.
  if (!x.isXConfigured() || !getLiveRedis()) return { deals: [], result: [], state: previous };
  const source = { name: "x", label: "X (Twitter)" };
  try {
    const { deals, state } = await x.fetchDeals(previous);
    return {
      deals: deals.map((d) => ({ ...d, source: "x", isStackable: isStackableDeal(d.title, d.description) })),
      result: [{ ...source, ok: true, count: deals.length }],
      state,
    };
  } catch (err) {
    return { deals: [], result: [{ ...source, ok: false, error: (err as Error).message, count: 0 }], state: previous };
  }
}

async function refresh(previous: LiveSnapshot | null): Promise<LiveSnapshot> {
  const [feeds, xPosts] = await Promise.all([
    aggregateDeals({ isFresh: (s) => FAST_SOURCES.has(s.name) }),
    readX(previous?.x),
  ]);
  const now = new Date();
  const deals = mergeDeals(previous?.deals ?? [], [...xPosts.deals, ...feeds.deals], now);
  const flipError = await addFlipChecks(deals);
  const alerts = takeAlerts(deals, now);
  const snapshot: LiveSnapshot = {
    fetchedAt: now.toISOString(),
    deals,
    results: [...xPosts.result, ...feeds.results],
    flipError,
    x: xPosts.state,
  };
  await writeSnapshot(snapshot);
  // After saving, so a slow or failed send can't repeat the alerts.
  await sendDealAlerts(alerts);
  return snapshot;
}

export async function getLiveFeed({ manual = false, fromTimer = false } = {}): Promise<LiveSnapshot> {
  const snapshot = await readSnapshot();
  const age = snapshot ? Date.now() - new Date(snapshot.fetchedAt).getTime() : Infinity;
  // The timer keeps its own pace; an open page's refresh a minute earlier
  // mustn't make it skip a round.
  const maxAge = manual || fromTimer ? MANUAL_REFRESH_MIN_AGE_MS : SNAPSHOT_MAX_AGE_MS;
  if (snapshot && age < maxAge) return snapshot;
  if (inFlight) return inFlight;
  if (!(await takeLock()) && snapshot) return snapshot;

  inFlight ??= refresh(snapshot).finally(async () => {
    inFlight = null;
    await releaseLock();
  });
  return inFlight;
}
