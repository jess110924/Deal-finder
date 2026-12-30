import { Redis } from "@upstash/redis";
import { aggregateDeals, type SourceResult } from "@/lib/aggregate";
import { isLikelyPriceError, topicFor, type LiveDeal } from "@/lib/channels";
import { mapWithConcurrency } from "@/lib/concurrency";
import { canCheckFlip, checkFlip } from "@/lib/flipCheck";
import type { Deal } from "@/lib/types";

export type LiveSnapshot = {
  fetchedAt: string;
  deals: LiveDeal[];
  results: SourceResult[];
  // Why eBay checks aren't running, if they aren't.
  flipError: string | null;
};

export const LIVE_REFRESH_MS = 5 * 60_000;
// Slightly under the page's 5 minutes, so its timer never lands just
// before the snapshot expires and waits a whole extra round.
const SNAPSHOT_MAX_AGE_MS = LIVE_REFRESH_MS - 20_000;
const MANUAL_REFRESH_MIN_AGE_MS = 60_000;

const SNAPSHOT_KEY = "live-feed:v1";
const LOCK_KEY = "live-feed:lock";
const LOCK_SECONDS = 55;

const KEEP_HOURS = 48;
const MAX_DEALS = 500;
const MAX_DESCRIPTION = 220;
const FLIP_CHECKS_PER_REFRESH = 12;
const FLIP_CHECK_CONCURRENCY = 6;

// Re-read on every refresh. Everything else keeps its own longer cache:
// the merged keyword searches are 17 requests between them, and Keepa is
// metered.
const FAST_SOURCES = new Set([
  "freebies",
  "frontpage",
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
let redis: Redis | null = null;

function getRedis(): Redis | null {
  if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) return null;
  return (redis ??= Redis.fromEnv());
}

async function readSnapshot(): Promise<LiveSnapshot | null> {
  const db = getRedis();
  if (!db) return memorySnapshot;
  try {
    return (await db.get<LiveSnapshot>(SNAPSHOT_KEY)) ?? memorySnapshot;
  } catch {
    return memorySnapshot; // the feed still works without the database
  }
}

async function writeSnapshot(snapshot: LiveSnapshot): Promise<void> {
  memorySnapshot = snapshot;
  try {
    await getRedis()?.set(SNAPSHOT_KEY, snapshot, { ex: KEEP_HOURS * 3600 });
  } catch {
    // Kept in memory; the next refresh tries again.
  }
}

/** False only when another server instance is already refreshing. */
async function takeLock(): Promise<boolean> {
  try {
    const db = getRedis();
    return !db || (await db.set(LOCK_KEY, 1, { nx: true, ex: LOCK_SECONDS })) === "OK";
  } catch {
    return true;
  }
}

async function releaseLock(): Promise<void> {
  try {
    await getRedis()?.del(LOCK_KEY);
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
    };
  });

  return [...current, ...previousById.values()]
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

async function refresh(previous: LiveSnapshot | null): Promise<LiveSnapshot> {
  const { deals: incoming, results } = await aggregateDeals({ isFresh: (s) => FAST_SOURCES.has(s.name) });
  const now = new Date();
  const deals = mergeDeals(previous?.deals ?? [], incoming, now);
  const flipError = await addFlipChecks(deals);
  const snapshot = { fetchedAt: now.toISOString(), deals, results, flipError };
  await writeSnapshot(snapshot);
  return snapshot;
}

export async function getLiveFeed({ manual = false } = {}): Promise<LiveSnapshot> {
  const snapshot = await readSnapshot();
  const age = snapshot ? Date.now() - new Date(snapshot.fetchedAt).getTime() : Infinity;
  if (snapshot && age < (manual ? MANUAL_REFRESH_MIN_AGE_MS : SNAPSHOT_MAX_AGE_MS)) return snapshot;
  if (inFlight) return inFlight;
  if (!(await takeLock()) && snapshot) return snapshot;

  inFlight ??= refresh(snapshot).finally(async () => {
    inFlight = null;
    await releaseLock();
  });
  return inFlight;
}
