import { parseSocialPost } from "@/lib/socialPost";
import type { RawDeal } from "@/lib/types";

/**
 * X (Twitter), through its official paid API. Off until X_BEARER_TOKEN and
 * X_ACCOUNTS are both set. X charges per post returned ($0.005 as of
 * 2027-01), so each call asks only for posts newer than the last one, and
 * X_MAX_POSTS_PER_DAY is a hard stop.
 */
export type XState = { sinceId: string | null; checkedAt: string; day: string; readToday: number };

const PRICE_PER_POST = 0.005;
const DEFAULT_MAX_POSTS_PER_DAY = 100;
const MIN_RESULTS = 10; // the API's own minimum and maximum
const MAX_RESULTS = 100;
const FIRST_LOOKBACK_MS = 60 * 60_000;
// A since_id older than the 7-day search window is an error.
const MAX_SINCE_ID_AGE_MS = 24 * 60 * 60_000;

function accounts(): string[] {
  return (process.env.X_ACCOUNTS ?? "")
    .split(",")
    .map((a) => a.trim().replace(/^@/, ""))
    .filter((a) => /^\w{1,15}$/.test(a));
}

export function isXConfigured(): boolean {
  return Boolean(process.env.X_BEARER_TOKEN) && accounts().length > 0;
}

type Post = {
  id: string;
  text: string;
  created_at?: string;
  entities?: { urls?: { expanded_url?: string; unwound_url?: string }[] };
};

function toDeal(post: Post): RawDeal | null {
  const parsed = parseSocialPost(post.text);
  const url = post.entities?.urls?.find((u) => u.expanded_url && !/^https?:\/\/(x|twitter)\.com\//.test(u.expanded_url));
  if (!parsed) return null;
  return {
    ...parsed,
    id: `x-${post.id}`,
    link: url?.unwound_url ?? url?.expanded_url ?? `https://x.com/i/status/${post.id}`,
    imageUrl: null,
    pubDate: post.created_at ? new Date(post.created_at).toISOString() : null,
    creator: null, // usernames are a separately billed lookup
  };
}

export async function fetchDeals(previous: XState | undefined, now = new Date()): Promise<{ deals: RawDeal[]; state: XState }> {
  const day = now.toISOString().slice(0, 10); // X's billing day is UTC
  const readToday = previous?.day === day ? previous.readToday : 0;
  const cap = Number(process.env.X_MAX_POSTS_PER_DAY) || DEFAULT_MAX_POSTS_PER_DAY;
  const remaining = cap - readToday;
  if (remaining < MIN_RESULTS) {
    throw new Error(`Today's limit of ${cap} posts ($${(cap * PRICE_PER_POST).toFixed(2)}) is used up. Starts again at midnight UTC.`);
  }

  const url = new URL("https://api.x.com/2/tweets/search/recent");
  url.searchParams.set("query", `(${accounts().map((a) => `from:${a}`).join(" OR ")}) -is:retweet -is:reply`);
  url.searchParams.set("max_results", String(Math.min(MAX_RESULTS, remaining)));
  url.searchParams.set("tweet.fields", "created_at,entities");
  const sinceAge = previous ? now.getTime() - new Date(previous.checkedAt).getTime() : Infinity;
  if (previous?.sinceId && sinceAge < MAX_SINCE_ID_AGE_MS) url.searchParams.set("since_id", previous.sinceId);
  else url.searchParams.set("start_time", new Date(now.getTime() - FIRST_LOOKBACK_MS).toISOString());

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${process.env.X_BEARER_TOKEN}` },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`X request failed: ${res.status} ${res.statusText}`);
  const json = await res.json();
  const posts: Post[] = json?.data ?? [];
  return {
    deals: posts.flatMap((p) => toDeal(p) ?? []),
    state: {
      sinceId: json?.meta?.newest_id ?? previous?.sinceId ?? null,
      checkedAt: now.toISOString(),
      day,
      readToday: readToday + posts.length,
    },
  };
}
