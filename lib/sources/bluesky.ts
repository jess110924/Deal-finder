import { parseSocialPost } from "@/lib/socialPost";
import type { RawDeal } from "@/lib/types";

// Bluesky's public API is free and needs no key. These US accounts were all
// posting priced deals when checked on 2027-01-02. Left out: accounts that
// post thousands of affiliate links a day, and Canadian and UK ones.
export const BLUESKY_ACCOUNTS: { handle: string; label: string }[] = [
  { handle: "wario64.bsky.social", label: "Wario64" },
  { handle: "cheapassgamer.com", label: "CheapAssGamer" },
  { handle: "nstock.io", label: "nStock restocks" },
  { handle: "techdropsdeals.bsky.social", label: "Tech Drops" },
  { handle: "bytesizeddeals.bsky.social", label: "Byte Sized Deals" },
  { handle: "pokelectapp.bsky.social", label: "Pokelect" },
  { handle: "pokemondrop.bsky.social", label: "Pokemon Drop" },
  { handle: "studsteals.bsky.social", label: "StudSteals LEGO" },
  { handle: "nintendeal.com", label: "Nintendeal" },
  { handle: "gamingdealsinus.bsky.social", label: "Gaming Deals US" },
  { handle: "bigfootclearance.bsky.social", label: "Bigfoot Clearance" },
  { handle: "hoomandeals.bsky.social", label: "Hooman Deals" },
  { handle: "glitchdotdeals.bsky.social", label: "Glitch Deals" },
];

const POSTS_PER_ACCOUNT = 20;

type Embed = {
  external?: { uri?: string; thumb?: string };
  images?: { thumb?: string }[];
  media?: Embed;
};
type FeedEntry = {
  reason?: unknown; // present on reposts
  post: {
    uri: string;
    record: { text?: string; createdAt?: string; facets?: { features?: { uri?: string }[] }[] };
    embed?: Embed;
  };
};

function toDeal({ post }: FeedEntry, label: string): RawDeal | null {
  const parsed = parseSocialPost(post.record.text ?? "");
  const media = post.embed?.media ?? post.embed;
  // The first link in the text is the "buy" one; a link card can be the
  // account's own page about it.
  const link = post.record.facets?.flatMap((f) => f.features ?? []).find((f) => f.uri)?.uri ?? media?.external?.uri;
  if (!parsed || !link) return null;
  const posted = new Date(post.record.createdAt ?? "");
  return {
    ...parsed,
    id: post.uri,
    link,
    imageUrl: media?.images?.[0]?.thumb ?? media?.external?.thumb ?? null,
    pubDate: Number.isNaN(posted.getTime()) ? null : posted.toISOString(),
    creator: label,
  };
}

async function fetchAccount(handle: string, label: string, fresh: boolean): Promise<RawDeal[]> {
  const url = new URL("https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed");
  url.searchParams.set("actor", handle);
  url.searchParams.set("limit", String(POSTS_PER_ACCOUNT));
  url.searchParams.set("filter", "posts_no_replies");
  const res = await fetch(url, {
    ...(fresh ? { cache: "no-store" as const } : { next: { revalidate: 600 } }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Bluesky request failed: ${res.status} ${res.statusText}`);
  const feed: FeedEntry[] = (await res.json())?.feed ?? [];
  return feed.filter((e) => !e.reason).flatMap((e) => toDeal(e, label) ?? []);
}

/** One account failing (renamed, deleted) doesn't lose the others. */
export async function fetchDeals({ fresh = false } = {}): Promise<RawDeal[]> {
  const settled = await Promise.allSettled(BLUESKY_ACCOUNTS.map((a) => fetchAccount(a.handle, a.label, fresh)));
  const ok = settled.filter((r) => r.status === "fulfilled");
  if (ok.length === 0) throw (settled[0] as PromiseRejectedResult).reason;
  return ok.flatMap((r) => r.value);
}
