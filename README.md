# Deal Finder

A fast-scanning deal aggregator: one feed, pulling from 27 active sources
(29 configured — 3 Reddit ones are built but currently disabled, see
Sources below), built for scanning quickly rather than passively waiting
for Discord alerts. Dark theme, product thumbnails on every source. Also
has a `/cards` page for finding underpriced sports card and Pokémon card
listings on eBay.

## /cards — underpriced trading card finder

Different shape from the main deal feed: instead of comparing a price
against its own history (like Keepa does), this compares a **live eBay
listing** against an **independent reference price** (PriceCharting).
Search a card name; it looks up PriceCharting's ungraded market value and
eBay's current Buy It Now listings for that search, then flags any listing
priced 20%+ below the reference **and** actually profitable to resell
after eBay's real selling fee (see "Real profit" below) — not just
cheaper-looking.

Covers two categories, picked via a toggle on both the search box and the
watchlist add form: **Sports** and **Pokémon**. Each uses a different
PriceCharting domain and a different eBay category id under the hood (see
the gotcha section below) — everything else (the threshold, graded/bundle
filtering, the watchlist, saved finds) works identically for both.

**Graded slabs (PSA/BGS/SGC/CGC) and multi-card lots are excluded from the
comparison.** Graded cards sell for multiples of an ungraded reference
price, so comparing them would produce false "amazing deal" signals rather
than real ones; a lot of several cards for one price isn't comparable to a
single-card reference at all. Grading is detected via eBay's own
`condition` field (confirmed reliable: literally "Graded" vs "Ungraded"),
not a title guess — an earlier title-regex version of this filter missed
titles like "PSA Graded Mint 9" (words between "PSA" and the grade number)
and let real graded slabs slip through undetected.

### Setup

Needs these in `.env`:

```
PRICECHARTING_API_KEY=your-existing-key
EBAY_CLIENT_ID=...
EBAY_CLIENT_SECRET=...
```

Get the eBay credentials free at [developer.ebay.com](https://developer.ebay.com) →
Application Keys → use the **Production** App ID and Cert ID (not Sandbox).
Whichever environment runs the app needs its own copy of these (a local
`.env` for `npm run dev`, Vercel's project environment variables for
production).

Electronics Search (`/electronics`) additionally needs:

```
SOLD_COMPS_API_KEY=your-sold-comps-key
```

A paid, metered third-party API (`api.sold-comps.com`) — see
"/electronics — Electronics Search" below for the cost-conscious caps
this is used under. Nothing else in the app needs this key.

### A brief detour through sold comps, and back

This project spent a while comparing listings against real recent eBay
sold prices (`SOLD_COMPS_API_KEY`, a paid third-party scraper API)
instead of PriceCharting's estimated value — removing PriceCharting
entirely, then rebuilding a profit-in-dollars feature and an Auction
Sniper on top of sold comps. Reverted back to PriceCharting, requested
directly ("I do not want to use sold-comps"). `lib/sources/pricecharting.ts`,
`lib/soldComps.ts`, and `lib/sources/soldComps.ts` were all deleted and
recreated at various points in this project's history — see git history
around commits mentioning "PriceCharting" or "sold comps" if the
specifics of either era ever matter again.

**Kept from the sold-comps era, now powered by PriceCharting's price
instead:** the estimated-profit-in-dollars feature and the "only show
profitable listings" filter (see "Real profit" below) — both were judged
worth keeping regardless of which reference price feeds them. **Reverted
to how they worked before sold comps:** the main search/watchlist/
Discover reference price (back to PriceCharting), Player Search's "Check
similar listings" (back to comparing other active asking prices — this
one never used PriceCharting even before sold comps existed, so
"reverting" it means asking-price comparison, not PriceCharting), and
Auction Sniper (adapted to compare a live bid against PriceCharting's
reference instead of sold comps, since it didn't exist before the
sold-comps era and had no old version to revert to).

**Update: sold comps is back, scoped to one feature.** The note above
("nothing calls that API anymore") held true for a while, but no
longer — `lib/sources/soldComps.ts` was recreated when Electronics
Search (see "/electronics — Electronics Search" below) was requested to
compare against real sold prices instead of active asking prices. The
card side of the app still doesn't use it, by choice, same as this
section originally described; only Electronics Search does now, under
the tighter, cost-conscious caps documented there. If the sold-comps
subscription was ever downgraded or cancelled after reading the note
above, `SOLD_COMPS_API_KEY` needs to be live again for Electronics
Search to work.

### An important gotcha this was built around: pricecharting.com vs sportscardspro.com

The reference-price lookup (`lib/sources/pricecharting.ts`) queries
**`sportscardspro.com`** for the Sports category, not `pricecharting.com`
— same company, same account, same API key, same request/response format,
but a domain scoped specifically to sports cards. This isn't a style
choice: querying pricecharting.com's own domain for a sports card search
returns almost entirely irrelevant results (Funko figures, unrelated
products that happen to share a player's name — sometimes zero real
matches in the first 100 results for a very well-known card).
`pricecharting.com` itself is used for the **Pokémon** category instead —
confirmed live (a "1999 Base Set Charizard" query returns a real, sane
$489 ungraded reference), since sportscardspro.com is sports-only and
wouldn't return good Pokémon matches.

The eBay side has an equivalent split: Sports searches use category id
`212` ("Sports Trading Cards"); Pokémon searches use `183454` ("CCG
Individual Cards") — confirmed by searching "charizard pokemon card" with
no category filter and checking which categories real listings actually
fall under.

### Watchlist — adding cards and reviewing what's found

`/cards` also has a **watchlist**: add a card, and it gets checked once
immediately. Anything found underpriced *and* profitable gets saved to a
review list that persists until you dismiss it — server-stored (not just
your browser), so it's the same list regardless of which device you
check it from.

The automatic recurring re-check (every ~30 minutes via
`.github/workflows/check-watchlist.yml`) is **re-enabled** — requested
directly as the highest-leverage way to actually beat other buyers to an
underpriced listing, once the original reason it was disabled (the
sold-comps API's metered cost — an unattended job checking every listing
for every watched card projected to tens of thousands of calls/month)
stopped applying after the revert back to PriceCharting, which isn't
billed per-request the same way. `workflow_dispatch` still works too,
for an on-demand run from the Actions tab.

Adding a card runs one check immediately (takes a few seconds — it's a
real eBay search + PriceCharting check, the "Add" button shows
"Checking…" while it runs, capped to the cheapest 5 listings for the
same reasons as above) rather than only registering the card with
nothing to look at. If that immediate check happens to fail for some
reason, the card still gets added to the watchlist regardless — a
message says the check itself failed rather than acting like the add
did.

There's also a **bulk add** option ("Add multiple cards at once" link
under the search box) for seeding the watchlist with many cards in one
shot instead of typing them one at a time — paste one card per line (or
comma-separated). Bulk-added cards skip the immediate check (running a
real search for 15-20+ cards sequentially would risk timing out, on top
of the sold-comps cost of doing so) — with the auto-check disabled, a
bulk-added card just sits on the list until you manually search it or
the auto-check is turned back on.

#### Triaging a find: My Picks and Mismatches

Requested directly, since a "Dismiss" button loses a find outright
either way — reviewing a find has three real outcomes, not two: a real
find you'll act on, a wrong match, or neither. Each find in the review
queue now has three actions instead of one:

- **✓ Save as pick** — checked and confirmed as an exact match and a
  real deal. Moves the find into a separate **My Picks** section
  (`lib/db.ts`'s `confirmFind`, stored under `card-confirmed`) instead of
  disappearing.
- **⚠ Flag mismatch** — checked and found to be comparing against the
  wrong card. Moves it into a **Mismatches** section (`flagMismatch`,
  stored under `card-mismatches`) instead of just losing it. This is
  deliberate: every accuracy fix in this project so far started from one
  concrete reported example (the Ja Morant/football-card mismatch, the
  Luka Doncic/Obsidian shared-reference bug) — this turns "the data's
  still wrong sometimes" from something that needs a screenshot into a
  running, structured log of real failures to actually look at.
- **Dismiss** — still there, for a find that's neither (not interested,
  or price too high) and doesn't need to go anywhere.

Both new actions also mark the find dismissed internally (same
mechanism `dismissFind` already used), so a future check (an on-add
check, a manual search, or the auto-check if it's turned back on)
doesn't just re-add the same listing right back into the review queue
after you've already triaged it. Both new sections have their own
"Remove"/"Clear" action to take something back out once you're done
with it (bought it, or the mismatch got fixed) — this doesn't undo the
dismissal, so it won't reappear in the review queue either way.

#### "↻ Refresh reference" — a saved find is a snapshot, not a live view

Reported directly, back when matching was still PriceCharting-based:
after a matching bug got fixed, an already-saved find kept showing the
exact same broken data anyway. Not a regression — a saved find's
comparison data is computed once, at the moment it's found, and stored
as-is; it was never recomputed against later matching-logic fixes.

Dismissing isn't a good answer here: `dismissFind` (and `confirmFind`/
`flagMismatch`) permanently blocklist that listing's item id
(`card-dismissed-ids`) so a real, still-available deal would never be
suggested again just because its cached data happened to be stale.
Added a third option instead — "↻ Refresh reference" on each find in the
review queue re-runs `findCard` for that one listing's title right now
and overwrites just its stored `reference`/`percentBelowReference`/
`estimatedProfitDollars` in place (`updateFindReference` in `lib/db.ts`,
`action: "refresh"` on `POST /api/cards/finds`) — the find stays exactly
where it is, just with current data. This is the general answer to a
problem that's come up more than once already: every future matching
fix will only apply to new finds unless an existing one is explicitly
refreshed, so this is the tool for "this looks wrong, is it actually
still wrong under today's logic?" without losing the find either way.

This needed two things the rest of the project doesn't use: an actual
database, and a way to run checks on a schedule with nobody's browser
open.

**Database**: [Upstash Redis](https://vercel.com/marketplace/upstash) via
Vercel's Storage tab (free tier: 256MB, 30K commands/day — far more than
this needs). Connecting it auto-injects `KV_REST_API_URL` /
`KV_REST_API_TOKEN`, which `lib/db.ts` reads automatically — no manual
key-copying for this one.

**Scheduling**: Vercel's own Cron Jobs cap out at once per day on the
free Hobby plan (any more frequent schedule fails at deploy time) — too
coarse for catching a listing before someone else buys it. Instead,
`.github/workflows/check-watchlist.yml` runs on a GitHub Actions
schedule every 30 minutes (no such cap there, and it's free) and calls
`POST /api/cards/check-watchlist` on the deployed site. That endpoint
sits outside the site's normal cookie-based login (see `proxy.ts`) since
a script has no browser session to present — it checks its own secret
instead. This was disabled for a while over the sold-comps API's metered
cost (see "A brief detour through sold comps, and back" above) and
**re-enabled** once that stopped applying after the revert back to
PriceCharting.

#### Setup

1. In Vercel: **Storage** tab → **Create Database** → **Upstash** → **Redis**
   → free tier → **Connect** to this project. This injects the two
   `KV_REST_API_URL`/`KV_REST_API_TOKEN` variables automatically.
2. Pick a random secret value and add it as `CRON_SECRET` in **both**:
   - Vercel's environment variables (so the endpoint recognizes it)
   - This GitHub repo's **Settings → Secrets and variables → Actions** (so
     the workflow can send it) — same value in both places
3. Also add a second GitHub Actions secret, `DEAL_FINDER_URL`, set to your
   deployed site's URL (e.g. `https://deal-finder-yourname.vercel.app`,
   **no trailing slash**)
4. Redeploy (any push does this, or trigger one manually)
5. It now runs automatically every 30 minutes. To also trigger a check
   on demand: on GitHub, go to **Actions** tab → "Check card watchlist"
   workflow → **Run workflow** button (works because of the
   `workflow_dispatch` trigger in the yml file, kept alongside the
   schedule).

### Discover — finding deals without naming a card first

**Currently disabled** — originally over the sold-comps API's metered
cost (see "A brief detour through sold comps, and back" above), which
stopped applying after the revert back to PriceCharting the same way it
did for the watchlist's schedule above. Kept disabled anyway, by choice,
when the watchlist schedule was re-enabled — Discover is noisier (a
guessed subject from a raw eBay title vs. a name you typed yourself), so
left manual-only rather than turned back on by default along with it.
Everything below describes what it does when run (manually, via
`workflow_dispatch`, or with the schedule uncommented).

The watchlist only ever checks cards it's explicitly told about — it
can't surface a card worth watching that nobody's added yet. Discover
(`lib/cardDiscovery.ts`, `app/api/cards/discover/route.ts`, built to run
hourly via `.github/workflows/discover-deals.yml`) fills that gap: it
browses eBay's live listings directly (no keyword, just the category — Sports or
Pokémon), checks each one against its own PriceCharting match, and saves
anything underpriced *and* profitable to the same "Saved finds" list as
the watchlist.

A few things this needed that a name-driven search doesn't — each found
by actually running it live and looking at the real results, not assumed:

- **What to browse.** eBay's Browse API allows a category-only browse
  with no `q` — confirmed live. Sorted by price ascending it was almost
  entirely near-worthless base commons (~$2-3); sorted by price
  descending it surfaced ultra-rare autographs/jerseys/1-of-1s instead —
  and *every one* of those came back matched against a wildly lower,
  clearly-wrong PriceCharting reference (a $1500 1-of-10 autographed
  jersey matched to an unrelated $6.50 base card), because PriceCharting's
  catalog doesn't really cover one-of-a-kind memorabilia. Settled on
  **sorted by newest-listed, within a $20-$300 band** (`lib/sources/ebay.ts`,
  `browseCategory`) — the range PriceCharting's catalog actually covers
  well (standard rookies/parallels), not the extremes.
- **The Pokémon category isn't Pokémon-only.** eBay's `183454` ("CCG
  Individual Cards") turned out to be a shared bucket across every
  non-sports card game — a keyword-free browse of it came back full of
  Naruto, Dragon Ball, One Piece, and Weiss Schwarz cards mixed in with
  Pokémon (confirmed live). Anchoring the Pokémon browse with `q=pokemon`
  fixed this completely (confirmed live: 15/15 results genuinely Pokémon
  afterward) — that's a category-level anchor baked into the code, not a
  card name you have to supply. Sports Trading Cards (212) didn't have
  this problem — results were plain football/baseball/hockey/soccer, all
  genuinely sports.
- **Junk that isn't a card.** A plain category browse also turned up
  non-card listings — a "Retail Shop Display Case" (an accessory) and a
  "Baseball Card and Memorabilia Collection" (a lot) both showed up live
  in testing. `isBundle()` (in `lib/cardComparison.ts`) already catches
  lot/bundle titles; a second pattern in `lib/cardDiscovery.ts`
  (`NON_CARD_PATTERN`) catches the accessory/collection kind it doesn't.
- **Match quality is genuinely lower than a deliberate search.** This is
  worth being honest about: testing live, feeding a full freeform eBay
  title (year, set, parallel name, serial number, and all) into
  PriceCharting's search frequently returned an unrelated product as the
  top match rather than the right one — more often than not, in the
  batches tested. The threshold direction protects against this turning
  into a false "deal" (a bad match only becomes a problem if it happens
  to look *underpriced*, and in every mismatch observed during testing it
  went the other way — the listing was worth far more than whatever
  unrelated product got matched, not less), so nothing false-positive
  showed up in testing. But it does mean Discover may go a while between
  genuine finds, and a higher bar than the usual 20%
  (**25%**, `DISCOVERY_THRESHOLD_PERCENT`) adds a small further margin.
  The real safeguard either way is the reference link attached to every
  discovered find — check that before trusting one, every time.
- **API cost.** Each run makes one PriceCharting lookup per browsed
  listing (~25 per category × 2 categories per hourly run), on top of
  what the watchlist already uses — noticeably more than the watchlist
  alone. That's why it runs hourly rather than every 30 minutes. Both the
  batch size (`limit` in `discoverDeals`) and the cron schedule are easy
  to tune up or down depending on what PriceCharting's plan actually
  allows.
- **This actually broke in production, silently, for a while.** Both this
  endpoint and check-watchlist failed on every single scheduled run from
  the day they were set up — not a code bug, a missing GitHub Actions
  secret (`DEAL_FINDER_URL` was never actually added, so the workflow's
  curl command had no host to send the request to and failed instantly
  with a malformed-URL error; `CRON_SECRET` was missing too). Diagnosed
  by checking the GitHub Actions run history directly
  (`api.github.com/repos/.../actions/workflows/.../runs`) rather than
  guessing. Once those two secrets were actually added, a second, real
  bug surfaced: the original `discoverDeals` checked each browsed listing
  against PriceCharting one at a time in a loop — up to 25 sequential
  round-trips per category, ~50 total per run — which was slow enough to
  exceed Vercel's serverless function timeout outright (confirmed live: a
  production run got no response at all after 60 seconds). Fixed with
  bounded concurrency (`mapWithConcurrency` in `lib/cardDiscovery.ts`,
  6 at a time — fully unbounded, all 25 at once, risks looking like
  abusive traffic to PriceCharting instead) plus running both categories
  in parallel rather than sequentially, and an explicit
  `export const maxDuration = 60` (Vercel Hobby's ceiling) as a backstop.
  Confirmed live after the fix: full run in ~18 seconds.

No separate setup needed — it reuses the same `PRICECHARTING_API_KEY`,
`EBAY_CLIENT_ID`/`EBAY_CLIENT_SECRET`, `CRON_SECRET`, and
`DEAL_FINDER_URL` GitHub secret already configured for the watchlist.

### Player Search — the manual "browse a player, then check the margin" workflow

Built to replace a specific manual process directly: search a player,
scan for cards in a $30-$100 sweet spot, pick one, then check what
similar listings of that exact card go for before buying. `PlayerSearch`
(`components/PlayerSearch.tsx`, `lib/playerSearch.ts`,
`app/api/cards/player-search` + `app/api/cards/peer-check`) does the
first part as a price-banded eBay browse and the second as an on-demand
"Check similar listings" button per result.

The first part originally had "no comparison figure — a player name
isn't one product." That's still true of the *query* (there's no single
PriceCharting reference for "Jalen Johnson"), but each *listing* now
gets its own — requested directly, extending the profit filters built
for Auction Sniper (see below) here too. Same "each listing gets its
own comparison, never a shared one" rule as manual search and Auction
Sniper (see evaluateListing's doc comment in lib/cardComparison.ts for
why that matters), same `findCard`/`buildReferenceInfo`/
`estimateResaleProfitDollars` machinery, and the same two adjustable
filters:

- **Min profit** (defaults to `$0`) — the dollar floor a listing's
  estimated profit must clear to show at all.
- **Show at least `N` profitable** (defaults to 25) — keeps fetching and
  evaluating further eBay pages, starting from the current offset, until
  `N` profitable listings are found, eBay's results run out, or
  `MAX_PAGES_PER_SEARCH` (4) is hit. The response carries `pagesSearched`
  and `reachedTarget` so the UI can say "found 4 of the 25 you asked for"
  honestly rather than pad or hide a shortfall — confirmed live
  searching "Victor Wembanyama" $30-$100: 153 listings found, 100
  checked across all 4 pages, 4 genuinely profitable, `reachedTarget:
  false` reported as such.

Also gained the same "search again for new results" pagination as
Auction Sniper: pressing Search again with the exact same query/price
band/sort/filters advances `offset` by however many pages the last
search consumed instead of re-fetching the identical batch; changing
any field resets to the start. And a sort toggle — "Highest profit
first" (the new default) or "Price: low to high" (the original order).
This can take meaningfully longer than the original plain browse
(confirmed live: ~25s checking up to 100 listings across 4 pages on a
cold PriceCharting cache), so `app/api/cards/player-search/route.ts`
sets `maxDuration = 60` same as Auction Sniper's route, and the UI shows
the same "checking further pages... this can take longer" note while a
multi-page search is in flight.

"Check similar listings" itself is unchanged by any of this — it still
compares against other currently-listed asking prices, never
PriceCharting, per the original revert (see "A brief detour through
sold comps, and back" above): it never used PriceCharting even before
sold comps existed, and there was no reason to start now just because
the listing *above* it gained its own PriceCharting check.

Each result also has a star (☆/★) — requested directly ("save certain
cards that I like so I can look at it later"). Starring POSTs a snapshot
of that listing (title, price, photo, condition, category, and the
player you searched for) to Redis via `lib/db.ts`'s `addFavorite`/
`getFavorites`/`removeFavorite` and `app/api/cards/favorites/route.ts`;
`components/CardFavorites.tsx` renders the saved list further down the
page (Auction Sniper's own star button, added later, feeds the same
list — see below). It's a separate, simpler flow from the watchlist
above: no rechecking, no live re-fetch — what's shown later is exactly
the snapshot from when you starred it (the listing may have sold or
changed price since). The star toggle is optimistic with rollback on
failure, same pattern as the watchlist actions below, so a failed save
(e.g. Redis not configured) doesn't leave a star looking saved when it
isn't.

#### The sold-comps era, briefly (historical)

"Check similar listings" used other **currently active** asking prices
for a while, since no eBay API key here gets access to sold/completed
listing data (confirmed live: the scope that would need,
`buy.marketplace.insights`, comes back `invalid_scope` for this app's
key — a separately-approved, restricted API most developer accounts
don't have) — that's back to the current behavior, described above.
In between, a paid third-party key for
[api.sold-comps.com](https://sold-comps.com) replaced that with real
eBay sold history everywhere on this page (search, watchlist, Discover,
Player Search, and a new Auction Sniper feature built specifically
around it), until it was reverted back to PriceCharting/asking-price
comparison (see "A brief detour through sold comps, and back" near the
top of this section). None of that code exists anymore — see git history
around commits mentioning "sold comps" if the specifics ever matter
again. Two lessons from that period did carry over into how PriceCharting
matching already worked: search with a listing's full raw title, never a
keyword-stripped version, once something scores candidates instead of
trusting position 0; and grading has to be detected differently
depending on the data source, since not every API has eBay's structured
`condition` field.

#### Real profit, not just "underpriced" — `lib/resaleProfit.ts`

Requested directly: "I want to be able to find cards on eBay that are
undervalued so I can resell them for a profit... make my process more
efficient." A raw "25% under reference" doesn't answer "is this actually
worth buying" — eBay takes a real cut of the resale (confirmed live via
web search against eBay's current published fee schedule, not assumed:
**13.25%** of the sale total for Sports/Non-Sport Trading Cards and CCGs,
up to $7,500, plus a flat **$0.30** (orders $10 or under) / **$0.40**
(orders over $10) per order), and a cheap card's margin can get eaten
entirely by that flat per-order fee alone. Built during this project's
sold-comps period (see "A brief detour through sold comps, and back"
above) and kept after reverting back to PriceCharting — judged useful
regardless of which reference price feeds it.

`estimateResaleProfitDollars` (`lib/resaleProfit.ts`) computes: cost to
acquire (the listing's price **+ its own shipping cost**, pulled from
eBay's `shippingOptions` — confirmed live against real search results,
field is `item.shippingOptions[0].shippingCost.value`) vs. net proceeds
from reselling at PriceCharting's reference price (reference price minus
the estimated eBay fee on that amount). The result — `estimatedProfitDollars`
on `CardListingResult`/`SavedFind` — is shown directly ("Est. profit:
$12.40 after eBay fees" or "Est. loss: $1.10 after eBay fees", colored
good/critical) and is now the **primary sort key** on the manual search
page: most profitable first, not just "most % below average" — the
actual point of the app, front and center instead of requiring mental
math on every listing.

Deliberately does *not* try to model the cost of shipping the card back
out when it's resold — that's charged to (and paid by) whoever buys it
from you, the same way it was charged to you buying this one, so it's
treated as a wash rather than guessed at with no real data to base a
number on either way.

**`isProfitable`** replaced `isUnderpriced` as the actual gate for what
gets saved to the watchlist/Discover review queue
(`MIN_WORTHWHILE_PROFIT_DOLLARS = 5`, `checkCardAndSaveFinds` and
`discoverDeals`) — a listing can be "underpriced" and still not be worth
buying once the real fee is netted out, especially on cheap cards, and
the review queue's whole purpose is "is this worth acting on," not "is
this a smaller number than another number." `isUnderpriced`/
`percentBelowReference` are both still computed and shown as secondary
context (some cards are worth watching even at a smaller absolute
profit), just no longer the thing that decides what surfaces.

### Auction Sniper — live auctions, soonest-ending first

Requested directly: "any way I could find eBay auction listings that are
ending and see if I can snipe them for a deal?" A completely different
eBay search mode from everything else on this page — auctions, not Buy
It Now — with its own section (`components/AuctionSnipe.tsx`,
`lib/auctionSnipe.ts`, `app/api/cards/auctions/route.ts`).

eBay's Browse API supports this directly, confirmed live rather than
assumed (undocumented in anything checked ahead of time): the same
`item_summary/search` endpoint accepts `buyingOptions:{AUCTION}` as a
filter and `endingSoonest` as a sort value, and returns `currentBidPrice`,
`bidCount`, and `itemEndDate` on each result instead of the fixed `price`
a Buy It Now listing has — `searchAuctionListings` in `lib/sources/ebay.ts`
wraps this, deliberately with `cache: "no-store"` (not the 5-minute cache
`searchListings` uses) since a stale current bid or end time defeats the
entire point.

Each auction gets the same per-listing PriceCharting check and profit
estimate as manual search (same `findCard`/`buildReferenceInfo`/
`estimateResaleProfitDollars` machinery), capped to the *soonest-ending*
`AUCTION_MAX_LISTINGS_TO_EVALUATE` (25) rather than cheapest-first for the
lookup itself — those are the actual candidates worth spending a lookup
on regardless of the display sort described below — fetched from a pool
of up to `AUCTION_FETCH_LIMIT` (50) raw auctions, with one deliberate
difference in framing: the profit shown is explicitly labeled "if won at
this bid," never presented as a guaranteed number the way a Buy It Now
listing's profit is. A live auction's current bid is not its final
price — an auction with real time left, or bids already on it, can and
does climb well past where it sits now. The `maxHours` filter ("ending
within 15 minutes / 30 minutes / 1 hour / 6 hours / 24 hours / 3 days /
any time") exists because sniping is inherently about a specific window
to act in, not a general browse — an auction three days out with $0
profit potential *right now* tells you nothing about what it'll actually
close at. `maxHoursRemaining` in `searchEndingAuctions` takes fractional
hours, so "30 minutes" is just `0.5`.

Three more requested directly, together fixing a real "not getting any
listings" report:

- **Only profitable auctions are shown**, same `isProfitable`/`wasChecked`
  filtering as manual search's "only show profitable" — "loss listings
  are of no use to me" applies here too. The transparency line ("N
  auctions found · M checked against PriceCharting · K profitable")
  makes "0 shown" legible the same way: it's the difference between
  "checked 25, none profitable" and "found 40, only checked 25."
- **Its own, much lower default profit bar** —
  `DEFAULT_MIN_AUCTION_PROFIT_DOLLARS = 0` (strictly greater than zero,
  not manual search's $5 `MIN_WORTHWHILE_PROFIT_DOLLARS`), requested
  directly: "make sure the listings that do show up are profitable even
  if it's a penny." Confirmed live this was the actual cause of "I'm not
  getting any listings" — a real search returned several auctions
  sitting at $0.25-$0.80 profit that the shared $5 floor was filtering
  out entirely. Sniping is a faster scan of what's worth a second look,
  not manual search's "worth the effort of a real flip" bar. Now an
  adjustable filter too (see "Min profit" below), not just a fixed
  default.
- **The evaluation cap and fetch limit both went up** (12→25 evaluated,
  30→50 fetched) — confirmed live a "within the day" search was only
  checking 12 of the 20-25 auctions eBay actually returned, missing real
  profitable ones sitting just past the old cap. PriceCharting isn't
  billed per-request the way sold comps was (see "A brief detour through
  sold comps, and back" above), so there's no cost reason to keep this
  as tight as the sold-comps era did.

Also fixed as part of the same report ("make sure the PriceCharting card
matches the eBay auction card"): a real bundle-listing mismatch caught
live in an Auction Sniper result — "43 Ja Morant Cards In Penny Sleeves"
slipped past the existing bundle filter (no "lot"/"bundle"/parenthesized-
count phrasing) and got compared against a single-card reference price,
producing a nonsense profit estimate on a $3.99 bid. `isBundle` in
`lib/cardKeywords.ts` now also catches "`<count> <a few words> Cards`"
at the start of a title, anchored so it doesn't fire on a title that
starts with a year (`^\d{1,3}\s+...` requires the leading number be 1-3
digits, and a year is always 4). Shared by every feature that calls
`isBundle` (search, watchlist, Discover, Auction Sniper), not just this
one.

**Repeat searches now page forward instead of re-fetching the same
batch**, requested directly: "if I search and don't see anything, I can
search again and I get new results." Before this, an unchanged
query/category/window/sort always hit eBay for the exact same
soonest-ending `AUCTION_FETCH_LIMIT` auctions — "0 profitable" on a
repeat click could never change until an actual auction closed or a new
one got listed. `AuctionSnipe.tsx` now tracks the last-searched
query/category/window/sort/filters as a key; pressing Search again with
that *exact same* key sends `offset` (a param threaded through
`app/api/cards/auctions/route.ts` → `searchEndingAuctions` →
`searchAuctionListings`) forward by however many pages the *last* search
actually consumed (`lastPagesSearched` — see the target-count filter
below, since a single click can now use more than one page on its own),
wrapping back to 0 after 8 pages, so it explores further into eBay's
results instead. Changing any search field counts as a new search and
resets to the start — paging forward on genuinely different criteria
wouldn't make sense. A small note ("Showing a later batch... offset 50")
appears whenever `offset > 0`, so it's not silently doing something the
user can't see. Confirmed live: three repeat searches on the same query
correctly requested offset 0, 50, then 100 in sequence, and changing the
query reset back to offset 0.

**Two adjustable filters**, requested directly: "adjust the profit
dollar amount" and "show at least 25 profitable listings each search."
Both live in `AuctionSearchOptions` (`lib/auctionSnipe.ts`):

- **Min profit** replaces the fixed `DEFAULT_MIN_AUCTION_PROFIT_DOLLARS`
  with whatever the user sets (defaults to `0`, same as before) —
  `evaluateAuction`'s `isProfitable` check now takes this as a parameter
  instead of a hardcoded constant.
- **Show at least `N` profitable** (defaults to 25) makes
  `searchEndingAuctions` keep fetching and evaluating further eBay pages
  — starting at `offset`, advancing by `AUCTION_FETCH_LIMIT` each time —
  until either `N` profitable auctions have been found, eBay returns
  fewer than a full page (nothing left to page through), or
  `MAX_PAGES_PER_SEARCH` (4) is hit, whichever comes first. The response
  carries `pagesSearched` and `reachedTarget` so the UI can say "found 18
  of the 25 you asked for" honestly rather than silently returning fewer
  than requested — confirmed live with a `minProfit=10` search that
  genuinely only had 1 auction clearing that bar: `reachedTarget: false`
  after searching all 4 pages, reported as such rather than padded or
  hidden.

  This can take meaningfully longer than a single-page search (confirmed
  live: ~28s cold, checking up to 100 auctions against PriceCharting
  across 4 pages; a warm PriceCharting cache — see `pcFetch`'s 1-hour
  `revalidate` — brings repeat searches on the same query down to a few
  seconds), so `app/api/cards/auctions/route.ts` sets `maxDuration = 60`
  (same reason and same value as check-watchlist/Discover — see their
  route files) and the UI shows a "checking further pages... this can
  take longer" note while `minProfitable` is active and a search is in
  flight.

**Each auction also has a star (☆/★)**, requested directly ("add stars
to the auctions I find so I can add to my save list") — the same
`FavoriteCard`/`app/api/cards/favorites` mechanism Player Search's star
button uses (see above), just with an auction's own snapshot fields
instead of a plain listing's: `bidCount`, `endsAt`, and, when the
auction was checked, `estimatedProfitDollars` and `reference`. All of
these were added to `FavoriteCard` as optional fields (`source?:
"player-search" | "auction"` distinguishes which star button a favorite
came from; a favorite saved before Auction Sniper had one is treated as
`"player-search"`). `CardFavorites.tsx` shows the extra fields only when
present — a bid count and "if won at that bid" profit line for
auction-sourced favorites, nothing extra for Player Search ones. Placed
as an overlay button on the auction's photo (`position: absolute`, a
semi-transparent circle) rather than inline with the title/price row
Player Search uses, since Auction Sniper's card layout doesn't have a
side-by-side photo+details row to put it in.

Didn't exist before the sold-comps period (this was requested and built
during it), so there's no "old version" to revert to — it's adapted to
compare against PriceCharting's reference price instead, the same way
manual search was reverted.

### The keyword-extraction fix — why raw eBay titles make bad search queries

Reported directly, and confirmed live to be a serious problem, not a
minor one: feeding a full eBay title into either the reference-price
lookup or eBay's own search frequently returns the *wrong* product. Two
separate live failures drove this:

1. The reference-price lookup (PriceCharting, at the time) matched a
   rare 1-of-10 autographed jersey card against an unrelated $6.50 base
   card that happened to share enough words.
2. eBay's own keyword search, used for the peer/similar-listings
   comparison above, pulled a $2.25 "Blue Shimmer Prizm" into the
   "peers" of a "Gold Wave Prizms" card — and even after narrowing to
   just the distinctive phrase ("Blue Refractor"), it still pulled in a
   different, far cheaper "Red White & Blue Refractor" parallel, since
   that phrase contains the shorter one as a substring.

`lib/cardKeywords.ts` (`extractSearchKeywords`) fixes this by rewriting
a raw title into a short, targeted query: **subject + color/finish words
that actually identify the specific parallel + serial number**, dropping
year/brand/set noise. Confirmed live against the reported example:
`"Jalen Johnson 2025-26 Topps Chrome ORANGE Leather Refractor /25 Serial
Numbered"` → `"Jalen Johnson orange refractor /25"`.

A few things that made this trickier than it looks:

- **Word-boundary matching, not substring.** A naive `.includes()` check
  matched the color "red" inside "Serial **Numbe­red**" — confirmed live,
  it added a bogus "red" to every single query built from a title
  carrying that boilerplate phrase. Fixed with `\b`-anchored regexes.
- **"mint" is deliberately not a recognized color** — it's an extremely
  common condition term ("Near Mint", "Gem Mint") that would falsely
  match as the "Mint" parallel color on a large fraction of listings.
- **The serial-number denominator ("/150") is a second, independent
  safety net**, applied to the actual search *results* regardless of
  whether the query rewrite above could identify a subject to rewrite
  around. This matters: plenty of real titles start with the year, not
  the player, where the rewrite can't confidently proceed at all — but
  filtering results by a shared "/150" still cleanly separates real
  peers from same-named-but-different parallels, confirmed live.
- **Only activates when there's an actual parallel/serial signal to
  preserve**, and only when a subject (given directly by Player Search,
  or guessed for Discover) can be identified. A plain base-card query
  passes through unchanged — there's nothing to disambiguate, and the
  full query already works fine for those (extensively tested earlier
  in this project). This also means the main search box and watchlist
  only get rewritten when a print-run number is present — a short
  deliberate query like "2018 Panini Prizm Luka Doncic" is left alone,
  since rewriting it risks dropping the year and matching the wrong
  season's card instead.
- **Residual limitation, left visible rather than hidden:** even after
  both fixes, different sets/years can coincidentally share the same
  parallel name *and* the same print-run size (e.g. "Blue Refractor
  /150" exists across several different Topps/Bowman products across
  different years) — confirmed live, a peer-check still returned a
  genuine mix of these. Rather than trying to solve this perfectly, the
  full peer list is shown in the UI ("Show all N — check these are
  actually the same parallel") so a mismatch like this stays visible and
  checkable instead of silently skewing a hidden average.
- **A real bug this whole mechanism had, caught live:** the subject-
  guessing fallback (used when no subject is known, e.g. the main search
  box) took whatever text sits before the year as the subject — but that
  isn't always the player. Reported directly: `"Panini 2024-25 Noir
  Shadow Signatures Jalen Johnson Hawks SHA-JJO Auto 58/99"` guessed
  **"Panini"** (the manufacturer, sitting right before the year) as the
  subject, producing the query `"Panini /99"` — every actual identifying
  word, including the player's name, gone. That matched a completely
  unrelated card. Fixed by rejecting a guess when every word in it is a
  known manufacturer name (`BRAND_WORDS` in `lib/cardKeywords.ts`) — a
  mixed lead like "Panini Jalen Johnson" still keeps a real word to go
  on and isn't rejected, only a lead that's *entirely* brand names is.
  Confirmed live: the same query now correctly returns "Jalen Johnson
  [Gold] #7" from the right product line.

This is used in two places today: Player Search's peer-check (has a
known subject from the search box) and the main search box/watchlist's
eBay listings search (only when the query itself carries a serial
number) — narrowing eBay's own keyword search, which has no relevance
scoring to fall back on. It's never used to build the PriceCharting
lookup query (`findCard` in `lib/sources/pricecharting.ts` always
searches with the full raw title): once a scorer/ranker exists on the
other end — PriceCharting's own relevance scoring, described below —
stripping the query down first is pure downside.

### The PriceCharting-matching bug chain

Several accuracy bugs got found and fixed in this comparison, in order:
trusting whatever PriceCharting's search put first instead of scoring
candidates (a `"Ja Morant Select Concourse"` search put an unrelated
football card ahead of the real match — fixed by `findCard`'s relevance
scoring, which picks the best-scoring candidate rather than position 0),
then a deeper architectural bug where one shared reference got applied
to every listing in a broad search instead of each listing getting its
own (a bare `"Luka doncic"` watchlist entry flagged a $29.99 listing as
"45% under reference" against a completely unrelated $54.98 product,
sharing nothing but a player's name — fixed by giving each listing its
own `findCard` call in `evaluateListing`), then the
keyword-stripping-vs-relevance-scoring conflict described above. The
pattern across all of them — score candidates instead of trusting
position 0; give each listing its own comparison, never a shared one;
search with the full title once a scorer/ranker exists to make sense of
it — is baked into `lib/sources/pricecharting.ts` and
`lib/cardComparison.ts` today, including through the brief detour into
sold comps and back (see "A brief detour through sold comps, and back"
above): those modules kept the same rules rather than relearning the
lessons a second time.

Two more fixes on top, from a later "cards that come up aren't entirely
accurate" report:

- **A print-run denominator narrows the candidate pool before scoring.**
  "/150" in the query is one of the strongest disambiguators
  PriceCharting's product names carry — when the query has one and at
  least one candidate's own text has the same one, `findCard` scores only
  that subset first. Otherwise a wrong-denominator parallel ("Blue
  Refractor /99") can out-score the real one ("Blue Refractor /150") on
  generic word overlap alone.
- **Ties are broken by specificity, not API response order.** A real
  card and a "Collection"/"Ultra-Premium"/bundle variant of the same
  card often tie on word overlap (both match every query word); the
  bundle variant just has extra words the query didn't ask for. Confirmed
  live: `"Mega Charizard X ex 109/094 Phantasmal Flames Full Art Ultra
  Rare NM"` tied "Mega Charizard X ex #109" against "Mega Charizard X Ex
  Ultra-Premium Collection" — now broken in favor of the fewer-total-words
  candidate, the real single card, instead of leaving it to whichever
  PriceCharting happened to return first.

An IDF-weighted version of the overlap score (down-weight words most
candidates share, up-weight rare ones) was tried for this same report
and reverted after a live counterexample: querying the Charizard example
above, PriceCharting's own search had already pre-filtered to dozens of
relevant "Phantasmal Flames" candidates, so "mega"/"charizard"/
"phantasmal"/"flames" — the actual subject — got down-weighted as "too
common," and a "Sprigatito [Horizons Full Art] #109" candidate won
instead on the rarer, coincidental overlap of "full"/"art"/"109". IDF
assumes a broad, mostly-irrelevant corpus where a shared word is noise;
here the corpus is already narrowed to relevant results, so a shared
word is usually the real signal. Worth remembering if this scorer gets
revisited again.

## Stack

- Next.js 16 (App Router) + TypeScript + Tailwind
- Upstash Redis (via Vercel's Marketplace) for the card watchlist and saved
  finds — everything else has no database and is fetched live per request;
  the main deal feed's "dismissed" state lives in the browser's
  `localStorage` (per-device, not shared/synced) rather than here
- Dark theme only (no light mode / system-preference toggle) — this is a
  personal tool, not a public product, so committing to one look kept
  things simple

## Product images

Every source now carries a thumbnail, extracted from whatever that API
actually provides — verified against live data for each, not assumed:

- **Slickdeals / DansDeals** (RSS 2.0): the full-HTML `content:encoded`
  field usually opens with an `<img>` tag; regex-extracted, since the
  plain-text `description`/`contentSnippet` fields don't carry it
- **Reddit** (Atom): same idea, but the full HTML is in `content` directly
  — Atom has no separate encoded-content field the way RSS 2.0 does
- **CheapShark**: `thumb` field, straight from their API
- **Epic Games**: the `keyImages` array's `"Thumbnail"` entry
- **Keepa**: decoded from their `image` field (an array of ASCII character
  codes, not literal bytes — see `lib/sources/keepa.ts`)

A source with no image for a given post (rare, but happens) just omits the
thumbnail rather than showing a broken-image icon.

## Reddit sources are currently disabled

`r/deals`, `r/GameDeals`, `r/buildapcsales` are commented out in
`lib/config.ts`. What happened: Reddit blocks/rate-limits (403/429)
anonymous scraping traffic from cloud hosting IPs like Vercel's, regardless
of request volume — this showed up in production even though local testing
looked fine. The real fix is Reddit's OAuth API (`lib/sources/reddit.ts`,
already built), which gets treated as a legitimate authenticated client
rather than a scraper. That requires a Reddit "script" app — but Reddit's
current app-registration flow includes a review questionnaire (not just an
instant create-and-go), so this is on hold pending that approval.

To re-enable once approved: add `REDDIT_CLIENT_ID` / `REDDIT_CLIENT_SECRET`
to `.env` (and to Vercel's environment variables + redeploy), then
uncomment the three `reddit-*` entries in `lib/config.ts`.

## A cross-source duplicate bug ("disable all filters, still see results")

Reported directly and confirmed live to be a real, frequent problem, not
an edge case: with every source toggle turned off, the feed's own "N
shown" count correctly read 0, but the list below still showed dozens of
deals. Root cause: `aggregateDeals()` (`lib/aggregate.ts`) only deduped
by `id` *within* a single merged multi-URL source (PC Parts' six
keyword searches, say) — it never deduped *across* separate
`SourceConfig` entries. The same real Slickdeals thread frequently
matches more than one source's keyword search (a deal in the generic
Hot Deals firehose that also happens to match the Electronics search,
for instance) and both copies carry the identical `id`. Confirmed live:
128 distinct `thread-XXXXXXXX` ids duplicated across sources in one
fetch, not a handful.

That alone would just mean one real deal gets double- or triple-counted
in the feed — worth fixing on its own for accuracy ("N shown" was
inflated by every duplicate), but it also had a much stranger symptom:
React logged "Encountered two children with the same key" for every one
of those 128 duplicates, and — per React's own documented behavior for
duplicate keys ("may cause children to be duplicated and/or omitted,
the behavior is unsupported") — that corrupted list reconciliation
badly enough that shrinking `visibleDeals` down to zero (all sources
off) left stale `<DealRow>` elements on screen instead of actually
removing them. Confirmed live: disabling every source dropped the
computed count to 0 but left up to 110 rendered deal rows in the DOM,
matching the report exactly.

Fixed by deduping globally, once, after every source's fetch resolves,
instead of per-source: `aggregateDeals()` now collects each source's raw
deals into a `SOURCES`-indexed array first, then builds the final
`deals` list by walking `SOURCES` in their own declared order (not
fetch-completion order, which `Promise.all` doesn't preserve and which
would otherwise make it unpredictable which source "wins" a collision
between refreshes) and skipping any `id` already seen. Confirmed live
after the fix: 0 duplicate-key warnings, disabling every source now
correctly renders zero deal rows and shows the "Nothing here" message,
and the honest total dropped from 865 "shown" to 715 — the difference
being deals that were being counted more than once.

## Getting started

```bash
npm install
npm run dev
```

Visit http://localhost:3000. Works immediately with no setup — 8 of the 9
sources need no API key. The 9th (Keepa) needs your key, see below.

## Sources

| Source | Needs a key? | Covers |
|---|---|---|
| Slickdeals Freebies | No | Free samples, free food/restaurant offers |
| Slickdeals Hot Deals | No | General deals firehose |
| r/deals, r/GameDeals, r/buildapcsales | No | Reddit deal communities — disabled, see below |
| DansDeals | No | Credit card bonuses, cashback/points stacking |
| DealNews | No | Editorially-vetted deals across retailers, all categories |
| 9to5Toys | No | Tech/gadget deals, mostly Apple/Amazon-adjacent |
| Slickdeals PC Parts | No | GPU/CPU/motherboard/SSD/PSU/RAM deals + PC builds |
| Ben's Bargains | No | General deals firehose, Slickdeals-style |
| Slickdeals: Target | No | Deals mentioning Target specifically |
| Slickdeals: Walmart | No | Deals mentioning Walmart specifically |
| Slickdeals: Food & Grocery | No | Grocery items, restaurant gift cards/offers |
| Slickdeals: More Categories | No | Clothing, shoes, kitchen, toys, beauty, pet, travel, collectibles, sneakers |
| Slickdeals: Electronics | No | Headphones, chargers, tablets, general electronics |
| Slickdeals: Video Games & Consoles | No | Games, consoles, related gear |
| The Flight Deal (int'l flights) | No | US-city-to-international roundtrip flight deal alerts |
| CheapShark | No | PC games currently $0 across Steam, GOG, Epic, etc. |
| Epic Games Store | No | Epic's own free-game giveaways |
| **Keepa** | **Yes** | Real Amazon price-drop search across their whole catalog |

**DealNews and 9to5Toys** were added specifically to increase deal volume
(confirmed live before adding: ~49 and ~50 deals per fetch respectively,
real currently-active listings, not stale/cached content) — both are
plain RSS 2.0, no key needed, added the same way DansDeals was. One real
bug this surfaced: 9to5Toys' `<description>` is CDATA-wrapped, so HTML
entities inside it (its image URL had a literal `&#038;` instead of `&`)
never get XML-decoded the normal way — confirmed live, and fixed with an
entity-decode step in `lib/sources/rss.ts`'s `extractImage()` rather than
sending a malformed query string to the image CDN.

**Slickdeals PC Parts** was requested directly ("find PC parts for
cheap") and needed a different approach than DealNews/9to5Toys: Slickdeals
has no dedicated PC-parts *forum* to filter by (its forums are discussion
sections — Hot Deals, Freebies, Tech Support — not product categories),
but its site-wide keyword search does work well for this, confirmed live
per term (GPU, CPU, motherboard, SSD, "power supply", "RAM DDR5" each
returned real, relevant results; joining terms with "OR" into one query
was tried and does not work — it returns unrelated noise instead).
Rather than six separate always-visible source toggles in the feed UI,
`lib/config.ts`'s `SourceConfig` gained an optional `urls: string[]`
(alongside the existing single `url`) — `aggregate.ts` fetches all of
them with `Promise.allSettled` (so one bad sub-fetch doesn't fail the
whole merged source) and dedupes by item id, since a single full-PC-build
deal often matches several of the keyword searches at once. Confirmed
live: 113 deduped results, real GPU/CPU/RAM/SSD/motherboard/PSU deals and
some full-PC-build listings mixed in (expected — a prebuilt desktop's
listing mentioning its GPU/CPU specs legitimately matches those searches
too).

**Ben's Bargains** — a long-running, Slickdeals-style aggregator, added
after being asked directly for other sites like Slickdeals. Same pattern
as DealNews/9to5Toys: verified live before adding (real, currently-active
RSS 2.0 feed, 20 items per fetch, working images) rather than assumed
from its reputation alone. One of its items matched this app's existing
"stackable deal" detection (`lib/stackable.ts`, Subscribe & Save + coupon
code) on the very first live test.

**Slickdeals: Target / Slickdeals: Walmart** were requested directly
("any way to check target and Walmart?"). Kept as two separate sources
rather than merged like PC Parts — Target and Walmart deals don't
overlap (a deal is at one store, not both) and toggling one off without
the other is a reasonable thing to want. One real false positive turned
up live and got fixed before shipping: Slickdeals' search stems "Target"
to also match "targeted" (as in "this offer may be a *targeted* promo"),
completely unrelated to the retailer — a BJ's Wholesale membership renewal
showed up in the Target results this way. `SourceConfig` gained an
optional `retailerMatch` field; when set, `aggregate.ts` requires that
word to literally appear (word-boundary, case-insensitive) in the title
or description before keeping a result — confirmed live this removed the
BJ's false positive (and one more like it) while keeping every genuine
match, including titles that don't obviously mention the store by
themselves (Slickdeals' search matches a deal's full body/link, not just
its title — a plain "Kenmore Microwave" listing turned out to genuinely
link to target.com once checked).

**Slickdeals: Food & Grocery / Slickdeals: More Categories** were added
after being asked directly for maximum coverage ("food and all others...
anything and everything"). Checked for a dedicated grocery/food deals
site first — Krazy Coupon Lady's `/feed/` just redirects to their
JS-rendered homepage (no real feed behind it), Groupon has no RSS at
all — so both use the same keyword-search approach as PC Parts/Target/
Walmart. Worth knowing about the tradeoff made here: Slickdeals caps
*every* RSS feed at 25 items regardless of any parameter tried
(confirmed live), so a less-frequent category like food was already
liable to get crowded out of the generic Hot Deals firehose by
higher-volume ones even though it's technically posted there — a
dedicated search guarantees it a slice of visibility regardless. More
Categories in particular is intentionally broad-net rather than
precision-tuned: unlike Target/Walmart, there's no single brand word to
`retailerMatch` a whole category against, so it accepts more noise in
exchange for breadth (a Kindle ebook slipped into "beauty" results in
testing) — the same tradeoff PC Parts already makes for full-PC-bundle
listings. Together these push total live feed volume from ~551 to ~776
in testing.

**Slickdeals: Electronics / Slickdeals: Video Games & Consoles, plus
collectibles/sneakers folded into More Categories**, added directly for
resale ("I want to find profitable deals so I can sell them"). Every
candidate keyword confirmed live before deciding where it landed:
"electronics" and "video games" came back clean and genuinely relevant
(real headphones/tablet/console/game deals, not noise), so — same
reasoning as Target/Walmart getting their own toggle instead of being
folded into a broad bucket — they got dedicated sources. "collectibles"
and "sneakers" did not come back clean (kitchenware, board games, and
kids' slip-ons mixed in with the real hits), so those went into the
already-noise-tolerant More Categories bucket instead of getting their
own toggle. TechBargains was tried first and rejected — it sits behind a
Cloudflare bot challenge (confirmed live, same as PriceCharting's own
product pages elsewhere in this project), so no RSS feed is actually
reachable from here.

**The Flight Deal**, requested directly ("sometime next year I want to
travel outside the United States and I would like to get the best
possible deal"). Checked several dedicated travel-deal sites live before
picking one, same standard as everything else here — confirmed real
content, not assumed from reputation: `secretflying.com` sits behind a
Cloudflare bot challenge, same dead end as TechBargains above; `
thepointsguy.com/feed/` and `thriftytraveler.com/feed/` both resolve to
real, working RSS, but turned out to be general blog/editorial feeds —
credit card guides, "how to use Google Flights alerts," podcast
episodes, a hiring post — zero of 10 sampled Thrifty Traveler items were
an actual priced deal, so neither fits this app's "deal" format at all
regardless of topical relevance. `theflightdeal.com/feed/` is the
opposite: every item follows a strict "Airline: Origin – Destination.
$Price (Basic Economy) / $Price (Regular Economy). Roundtrip, including
all Taxes" format that `extractPrice` (`lib/sources/rss.ts`) parses
cleanly with no changes needed, updates multiple times an hour, and — of
16 live-sampled posts — 14 were international roundtrips from major US
cities (Bilbao, Warsaw, Porto, Bologna, Koh Samui, Dublin, Marrakech,
Geneva, Manila...), matching "outside the US" almost exactly, not a
coincidence given the site's whole focus is US-outbound flight deal
alerts. Left the existing `travel` keyword search inside More Categories
in place rather than removing it — that one catches hotel/cruise/package
deals a flight-specific feed never will, a different angle, not a
redundant one.

**Reddit (r/deals, r/GameDeals, r/buildapcsales) is fully built
(`lib/sources/reddit.ts`, OAuth-based specifically because Reddit
403s/429s anonymous RSS scraping from cloud IPs) but currently
commented out in `lib/config.ts`** pending `REDDIT_CLIENT_ID`/
`REDDIT_CLIENT_SECRET` — re-enable by uncommenting those three lines and
adding the two env vars once a Reddit script-type app is set up. This
remains the single biggest lever for more deal volume left on the
table (r/buildapcsales specifically would meaningfully add to PC parts
coverage on top of Slickdeals PC Parts above, since it's
community-curated rather than keyword-matched) — deliberately left out
again when general-source expansion was requested, rather than pursued
without being asked.

**Other easy levers, not yet done:**
- `KEEPA_MIN_DISCOUNT` (default 40) is a tunable env var, not a hard
  limit — lowering it (e.g. to 25) surfaces more real deals from the same
  API call, at no extra token cost. The independent `salesRankDrops90 > 0`
  check (see below) still guards against fake-looking ones regardless of
  where this threshold is set, so lowering it doesn't reopen that problem.
- `KEEPA_MAX_PAGES` (default 1, unchanged behavior) now exists too —
  requested directly ("Keepa/Amazon expansion"). Each additional page is
  its own metered Keepa API call (deduped by ASIN across pages), so
  raising it is an explicit opt-in rather than a default increase in
  token spend — see `fetchDeals`'s doc comment in `lib/sources/keepa.ts`.
- [IsThereAnyDeal](https://isthereanydeal.com/apps/) has a free public API
  that aggregates game deals across far more storefronts than CheapShark +
  Epic alone (Steam, GOG, Humble, Fanatical, and more) — would need a free
  API key signup, not yet integrated.

### Setting up Keepa

```bash
cp .env.example .env
```

Add your Keepa API key to `.env` as `KEEPA_API_KEY`. `KEEPA_MIN_DISCOUNT`
(default 40) sets the minimum percent-off threshold, and `KEEPA_MAX_SALES_RANK`
(default 300000) filters out obscure items — see "Filtering out fake-looking
deals" below for why that second one matters.

**Verified against a real account on 2026-09-08.** Keepa's API docs site
(keepa.com/api-docs) returns 403 to automated fetches, so this was built
from their official Python client's source code (github.com/akaszynski/keepa)
first, then corrected against real output once a key was available. One real
bug turned up that way: `current` is a flat array indexed by price type, but
`delta`/`deltaPercent`/`avg` are each a *nested* array of 4 windows —
`deltaPercent[window][priceType]`, not `deltaPercent[priceType]`. Reading it
at the wrong depth silently returned `undefined` for every deal (caught by a
defensive type-check, so it failed quiet rather than crashing) — every
result showed no discount at all, even though the actual filtering was
working correctly the whole time. Fixed and confirmed: a live run returned
150 deals, all with real 40–100% discounts matching the requested range.

`isRangeEnabled` / `isFilterEnabled` are also now confirmed to actually gate
`deltaPercentRange` (not just plausibly named) — verified by the returned
percentages landing inside the requested range once read from the right
place. Product images also work: Keepa's `image` field is an array of ASCII
character codes that decodes to a real filename on their image CDN.

### Filtering out fake-looking deals

A big "% off" from Keepa isn't always a real deal — the "original price" it's
measured against can be a one-off data glitch, or an inflated list price
nobody ever actually paid (self-published books are especially bad for
this: a $150 "list price" that was never real, discounted to $4.60, reads
as "97% off" but was never a $150 item to begin with). Two independent
checks now filter these out:

1. **Request-level**: `salesRankRange` (capped by `KEEPA_MAX_SALES_RANK`)
   excludes items with near-zero real sales, and `hasReviews: true` requires
   at least one actual customer review.
2. **Response-level**: `salesRankDrops90` — the number of times the item's
   sales rank actually dropped (a real sale happening) in the last 90 days —
   must be greater than zero. This field is confirmed present on every deal
   object from live testing, so it's a hard requirement, not a guess.

Verified against live data: the three most obviously-wrong results from
before this filter existed (a $150 community directory book, a random
Italian novel, an obscure trilogy book — all down to $4-13 with 90%+ "off")
are gone now, replaced by recognizable branded products (adidas, Field &
Stream, Amazon Essentials) with visible sales rank and a real recent-sale
count. The feed also now shows that sales rank + sale count directly under
each Keepa deal's title, so you can sanity-check it yourself without
clicking through to Amazon.

## /electronics — Electronics Search

Requested directly: "locate iPhones, Apple Watches and any electronics
cheaper than their average value so I can resell for profit." A
separate page/nav tab (`app/electronics/page.tsx`,
`components/ElectronicsSearch.tsx`, `lib/electronicsSearch.ts`,
`app/api/electronics/search/route.ts`) rather than folded into `/cards`
— electronics aren't trading cards, and there's no PriceCharting
equivalent for them at all.

**First version compared against other active eBay asking prices**
(same technique Player Search uses for cards — no new API, but asking
prices, not confirmed sales). **Upgraded shortly after, requested
directly** ("comparing against previous sold listings of the same exact
product"): `lib/sources/soldComps.ts` (`SOLD_COMPS_API_KEY`, a paid
third-party scraper API — eBay's own API won't grant sold/completed-
listing data without a restricted scope this app's key doesn't have)
replaced the peer-average entirely, no fallback — a profit number here
always means a real sold price, never silently something weaker when
sold comps come up empty. This is the same API and raw client this
project used once before, for trading cards, then removed (see "A brief
detour through sold comps, and back" above); recreated here rather than
reused as-is, since the card-era version had card-specific grading logic
that doesn't apply to electronics.

**This revisits a real cost history, and was scoped around it
deliberately, requested directly.** The sold-comps era's watchlist
check, capped at 5 listings/check, still projected ~7,200 calls/month
for a single watched card against a 10,000/month paid tier. Electronics
Search's free-text, any-electronics scope is far broader than one
trading card, and its eBay-only predecessor evaluated up to 25 listings
per page with auto-paging for a profit-count target — at sold-comps
volume that could have burned through a budget in a handful of
searches. So, before building this: per-search evaluation dropped from
25 to 12 (matching manual card search's original cap), the "show at
least N profitable" auto-paging feature was removed outright (no
multi-page loop chasing a target — a search costs at most
`MAX_LISTINGS_TO_EVALUATE` sold-comps calls, full stop), and lookup
concurrency dropped from 12 to 6 (no observed rate-limiting on this key,
just more caution with a paid API than the free eBay one gets).
Manually pressing Search again still pages forward through eBay's own
free results one page at a time — a user-initiated, bounded cost each
time, not an automatic loop.

**How a listing gets checked**, `getElectronicsSoldPricing` in
`lib/electronicsPricing.ts`: `fetchSoldComps` with the listing's own raw
title (confirmed live in the card era this matters — the scraper API
does its own eBay-style relevance ranking, and a stripped-down query
made results *worse*), average the sold prices, and compare the
listing's own price against that average via
`estimateElectronicsResaleProfitDollars` (`lib/resaleProfit.ts`) — the
same profit-after-fees math manual card search and Auction Sniper use.
Below `MIN_COMPS_FOR_REFERENCE` (3) real comps, the average is treated
as "not enough data" (`averageSoldPriceDollars: null`) rather than
computed from too small a sample. `soldSearchUrl` (eBay's own sold/
completed-listings search for that title) is always populated regardless
— the "verify this yourself" link, same role PriceCharting's productUrl
plays for cards. Pulled into its own module (rather than living directly
in `lib/electronicsSearch.ts`, where it started) once Electronics
Auction Sniper (below) needed the exact same lookup and filters applied
to a different price — a listing's asking price vs. an auction's current
bid — so a fix to the matching/filtering logic applies to both instead
of needing to be made twice.

**eBay's selling fee varies meaningfully by category** — a real
complication cards don't have, where one flat 13.25% rate covers the
whole Trading Cards category. Live web search found Cell Phones &
Smartphones specifically sits around 9%, general Consumer Electronics
around 13.6-14.95%, and couldn't get a confident, distinctly-sourced
number for Smart Watches specifically.
`estimateElectronicsResaleProfitDollars` uses 13.6% (the general
"most categories" rate as of the Feb 2025 fee update) as a single
default across all of Electronics Search, deliberately the *higher*,
more conservative of the numbers found — a wrong estimate should
understate profit, never overstate it, so on an actual phone/watch
listing (likely the lower ~9% bucket), real profit if resold is
probably *better* than what's shown, never worse for this reason.

**No eBay category restriction at all** — confirmed live before
deciding this: a guessed "Consumer Electronics" category id (293)
returned zero results for a real "iPhone 14 Pro 128GB" search, while the
same query with no category filter returned clean, correctly-
categorized results (eBay's own categorization put them under "Cell
Phones & Smartphones" on its own). `searchAnyListings`, a function in
`lib/sources/ebay.ts` alongside the existing card-category-scoped
`searchListings`, leaves `category_ids` unset entirely for the initial
eBay browse (the free part of this — only the subsequent sold-comps
lookup per listing is the paid part) — free text does the targeting,
which matters here since "electronics" spans far more eBay categories
than a fixed id list could reasonably enumerate.

**Two accuracy bugs caught live while testing the original eBay-peer-
average version, both still relevant and still fixed** (sold comps can
contain the same kinds of noise a scraper pulling real eBay sold history
would also pick up):

- A "$56.12 OEM Pull Replacement OLED Screen - Repair Part for Apple
  Watch Series 9" showed up as a "profitable" listing — a salvaged
  screen, correctly priced like a screen, not an underpriced watch.
  Matching the model name in a title doesn't mean it's the actual
  device. Fixed with a title pattern (`repair part`, `replacement
  part`, `oem pull`, `screen only`, `parts only`) applied to both the
  listings being evaluated and the sold comps they're compared against,
  same as the existing `isBundle`/broken-condition filters — confirmed
  live post-sold-comps-switch that a raw "Parts Only" / "Broken..."
  sale really does show up in real sold history for a popular search,
  so this filter still earns its keep.
- A real $530 iPhone 15 Pro got compared against a peer average of
  $4,028 — one wildly-priced peer that no title filter caught dragged
  the whole average up enough to make an ordinary listing look
  implausibly profitable. Rather than chase down that one listing's
  exact wording — no regex enumerates every "this isn't a comparable
  single unit" phrasing — `rejectPriceOutliers` drops any comparable
  priced more than 4x away (either direction) from the group's own
  *median* before averaging. Kept, generalized to work over sold comps'
  prices the same way it worked over peer listings' prices before.

**Adjustable filters, repeat-search pagination, and favoriting carried
over from Auction Sniper/Player Search**, trimmed to fit the cost
constraints above: **Min profit** (default $0) stayed; **Show at least
N profitable** did not (see the cost section above) — a **sort toggle**
(highest profit first / price low-to-high), **search-again pagination**
(repeat search with identical criteria pages forward through eBay's
results instead of re-fetching the same batch, one page at a time), and
a **star button** feeding the same shared Favorites list Player Search/
Auction Sniper use. `FavoriteCard` in `lib/db.ts` carries
`averageSoldPriceDollars`/`compCount`/`mostRecentSaleDate`/
`soldSearchUrl` for an electronics favorite (renamed from
`peerAveragePriceDollars`/`peerCount`, the eBay-peer-average version's
field names — a favorite saved under the old names just won't show that
line anymore, same as any other optional snapshot field from before it
existed); `category` is optional on the type, since Electronics Search
has no sports/Pokemon concept at all. `app/api/electronics/search/route.ts`
sets `maxDuration = 60` — up to `MAX_LISTINGS_TO_EVALUATE` sequential
batches of a third-party API whose real latency hasn't been measured
here, kept as a safety margin against Vercel's much shorter default.

### Electronics Auction Sniper

Requested directly: "catch ending auctions with potential profit" —
the same workflow as the trading-card Auction Sniper
(`lib/auctionSnipe.ts`), for electronics, on the same page
(`components/ElectronicsAuctionSnipe.tsx`, `lib/electronicsAuctionSnipe.ts`,
`app/api/electronics/auctions/route.ts`), checked against sold comps
instead of PriceCharting. Everything about the comparison itself —
`getElectronicsSoldPricing`, the parts-listing filter, the outlier
rejection — is the exact same shared logic Electronics Search above
uses, from `lib/electronicsPricing.ts`; only the price being compared
differs (a listing's asking price vs. an auction's current bid, via
`searchAnyAuctionListings`, a new category-unrestricted function in
`lib/sources/ebay.ts` alongside the existing card-category-scoped
`searchAuctionListings`).

Same cost-conscious caps as Electronics Search, for the identical
reason: `AUCTION_MAX_LISTINGS_TO_EVALUATE` (12, not the trading-card
version's 25), `LOOKUP_CONCURRENCY` (6, not 12), and no "show at least
N profitable" auto-paging — a search costs at most 12 sold-comps calls,
full stop. The ending-time filter (15 minutes through 3 days), sort
toggle (ending soonest / price low-to-high), and manual "search again"
pagination (one page per click, no auto-loop) all carry over from the
trading-card version unchanged — those don't touch the paid API, so
there was no cost reason to trim them.

Favoriting feeds the same shared list, with `"electronics-auction"` as
a fourth `FavoriteCard` source — carries both an auction's snapshot
fields (`bidCount`, `endsAt`) and Electronics Search's sold-comps fields
(`averageSoldPriceDollars`, `compCount`, `mostRecentSaleDate`,
`soldSearchUrl`) on the same favorite, something no single existing
source needed both halves of before.

Verified live: a real "iPhone 14 Pro 128GB" auction search found a
genuinely profitable result — $271 current bid, ending in under 3
hours, against a $418.73 real average sold price across 29 comps, for
an estimated $90.38 profit if won at that bid — exactly the "ending
soon and still underpriced" case sniping is built to catch, alongside
several correctly-excluded results (bids already near or above the
sold average, or too few comps to trust).

## /amazon — Amazon Deals

Requested directly: "a separate Amazon tab that I can link my Keepa API
to, to find deals on Amazon that use a coupon or promo code or price
errors." A dedicated page/nav tab (`app/amazon/page.tsx`,
`components/AmazonDeals.tsx`, `lib/amazonDeals.ts`,
`app/api/amazon/deals/route.ts`) rather than just a filter on the main
feed's existing Keepa source — "price errors" and "has a coupon" are
specific, narrower things than the main feed's general discount scan,
and (see below) coupon-checking needs its own separate, more expensive
API call that the main feed's lightweight integration was never built
to make.

**"Price errors" is an approximation, not a real Keepa signal** —
checked live and confirmed Keepa has no "this is a pricing mistake"
flag anywhere in its API. This page's "price error" filter is just a
much higher discount-percentage floor (default 70%, adjustable) than
the main feed's Keepa source uses (40%), stacked on the same
`salesRankDrops90 > 0` legitimacy check `fetchDeals` already applies
(see "Filtering out fake-looking deals" above) — an extreme discount
that's still backed by real recent sales, not a guess at what "looks
like" an error. Reuses `fetchDeals` directly rather than duplicating
it.

**Coupon detection needed real live investigation, and changed the
plan mid-build.** Checked live before writing any code: Keepa's
`/deal` endpoint (the one the discount browse above and the main feed
both use) has no coupon field anywhere on its response — inspected the
full raw shape of real deal objects to confirm. Coupon data only
exists on Keepa's per-product `/product` endpoint's `coupon` field,
confirmed live with real examples (e.g. `coupon: [889, 0]` on an actual
product with an active coupon, found in roughly 1 of 25 products
checked) — but that's a meaningfully more expensive call per item than
the deal browse itself, and testing this live (batch-checking ~250 real
ASINs to find working examples) burned through the test account's
remaining Keepa tokens for the period, hitting their rate limit
mid-investigation. `checkCoupons` in `lib/sources/keepa.ts` deliberately
returns only a boolean per ASIN, not a parsed dollar amount — the exact
meaning of the two numbers in the `coupon` array wasn't fully pinned
down before hitting that rate limit, and showing a confidently-wrong
dollar figure would be worse than not showing one; the Amazon link
itself shows the real terms. `stats`/`offers`/`history` are deliberately
left out of the `/product` request — each costs more tokens per ASIN
and none of it is needed just to check whether `coupon` is set.

Given that cost, coupon-checking is **opt-in and capped** —
`MAX_COUPON_CHECKS` (12) in `lib/amazonDeals.ts`, same cost-conscious
pattern as Electronics Search's sold-comps caps elsewhere in this
project: off by default, so a plain browse of this page never spends
the extra per-product tokens unless the "Check for coupons" box is
checked, and even then only the top 12 results from that search get
checked, not the whole batch.

Verified live (the parts that didn't require burning more tokens — see
above): the route correctly surfaces a real Keepa 429 (the test
account's token budget, still recovering from the investigation above)
as a clean, readable error instead of crashing — a realistic scenario
to have actually hit during development, not a contrived test.

## /live — Discord-style live deals

Channels on the left, deals posted like messages in the middle (newest at
the bottom), sources online/offline on the right.

- **How often it checks:** the open page asks for new deals every 5
  minutes. With no page open, nothing runs unless the scheduler below is set
  up.
- **What is re-read each time:** the feeds in `FAST_SOURCES`
  (`lib/liveFeed.ts`). The merged keyword searches (PC Parts, Food, More
  Categories) keep their 10-minute cache and Keepa keeps its 15-minute one,
  to stay polite and to protect Keepa tokens.
- **One shared snapshot:** results are saved in Upstash Redis for just
  under 5 minutes, so several tabs or devices don't multiply the requests.
  It also keeps 48 hours of deals. Without Redis it falls back to memory.
- **#flips:** new deals with a usable price are looked up on eBay's free
  Browse API (`lib/flipCheck.ts`). The expected sale price is the lower
  quartile of matching listings' ASKING prices, less the standard eBay fee
  and a flat $10 guess for shipping. A deal needs $10 and 20% profit to
  appear. It is an estimate, not sold data; each deal links to eBay's sold
  listings to confirm. The paid sold-comps API is never called here.
- **#price-errors:** titles that say so, or 80%+ off, which can also mean an inflated list price.
- Hidden deals, read markers and the alert setting are stored per browser.

### Checking around the clock

`POST /api/live/refresh` does the same check with no page open. It needs the
`x-cron-secret` header (the existing `CRON_SECRET`) and the Upstash database.
Vercel's free cron only runs daily, and GitHub's scheduled runs on this repo
have been landing 5-8 hours apart, so use Upstash QStash (free plan: 1,000
messages a day; this uses 288). In the Upstash console: **QStash → Schedules
→ Create**, then

- URL: `https://<your site>/api/live/refresh`, method `POST`
- Cron: `*/5 * * * *`, retries `0`, timeout `60s`
- Forwarded header: `x-cron-secret` with the value of `CRON_SECRET`

### Social posts

- **Bluesky** (`lib/sources/bluesky.ts`): free, no key. Edit `BLUESKY_ACCOUNTS` there
  to add or drop an account.
- **X** (`lib/sources/x.ts`): off until both `X_BEARER_TOKEN` and `X_ACCOUNTS`
  (comma-separated names) are set in Vercel. X charges per post read ($0.005
  in January 2027). `X_MAX_POSTS_PER_DAY` caps that; the default of 100 is at
  most $0.50 a day. Only `/live` reads X, and only with Redis connected,
  because the count is kept there.

### Alerts with the page closed

Turning on Alerts subscribes that device to Web Push (`lib/livePush.ts`,
`public/sw.js`) and sends it a test. New flips and posted price errors under
an hour old are sent once each. Signing keys are made on first use and kept in
Redis. On an iPhone (iOS 16.4 or later) the page must first be added to the
home screen and opened from there. With no page open, alerts depend on the
scheduler above.

## Using it efficiently

- **Source pills** (top) toggle which sources are shown — click to turn a
  source off/on. All start on.
- **Sort**: Newest (default) or Biggest discount (Keepa/CheapShark/Epic
  deals have a real percentage; RSS-sourced deals don't, and sort after the
  ones that do).
- **Dismiss** a single deal, or **Mark all read** to clear everything
  currently visible — both persist across reloads (localStorage), so a
  daily sweep only shows what's new since last time.
- **Refresh** re-fetches all sources on demand; this page doesn't auto-poll
  in the background — `/live` does (see below).
- **"$ and under"** filters to deals at or below a price ceiling you type
  in (e.g. "5" for $5-and-under) — requested directly. Only Keepa carries
  real structured price data; every RSS-based source's price is extracted
  from its title text instead (`extractPrice` in `lib/sources/rss.ts`),
  taking the first dollar amount found — checked against a broad real
  sample before writing this, and titles consistently lead or close with
  the actual deal price, with secondary amounts (free-shipping thresholds,
  multi-buy math) coming after it, not before. A title with no dollar
  amount but the standalone word "free" prices at $0 (covers the Freebies
  forum, which often never states a price because there isn't one).
  Confirmed live: 727 of 776 deals got a price this way, 101 of them
  genuinely $5 or under, with a sanity check confirming no $100+ deal
  slipped through. **While this filter is set, deals with no extractable
  price are hidden** rather than shown anyway — there'd be no way to tell
  whether an unknown price actually qualifies, so showing them would
  undermine the filter's whole point.

Dismissed-state is per-browser, not per-account — clearing browser data or
switching browsers resets it.

## Deploying publicly

Every source is cached for 10-15 minutes at the fetch layer (`next:
{revalidate}`), so repeated page loads within that window don't re-hit the
underlying APIs — this matters most for Keepa, a paid, token-limited
resource, but is also just polite to the free sources.

That caching alone isn't enough once this has a public URL, though — a
bot or crawler finding the link could still trigger fresh fetches often
enough to matter. So the whole site (including `/api/deals`) sits behind a
single shared password:

```
SITE_PASSWORD=pick-something-real
```

Set in your hosting platform's environment variables (never in a file that
gets committed). Leaving it unset only makes sense for local-only use — the
site is wide open without it.

## Project structure

- `app/page.tsx` — renders the feed
- `app/api/deals/route.ts` — aggregates all sources server-side, returns JSON
- `components/DealFeed.tsx` — the feed UI (filtering, sorting, dismiss)
- `lib/config.ts` — the list of sources
- `lib/aggregate.ts` — fetches all sources in parallel, isolates failures
- `lib/sources/rss.ts` — RSS/Atom fetcher (Slickdeals, Reddit, DansDeals)
- `lib/sources/cheapshark.ts`, `epic.ts` — free-game APIs
- `lib/sources/keepa.ts` — Amazon price-drop search + per-product coupon check (needs your API key)
- `app/amazon/page.tsx`, `components/AmazonDeals.tsx`, `lib/amazonDeals.ts` — Amazon Deals: extreme-discount "price errors" + opt-in coupon checking
- `app/api/amazon/deals/route.ts` — its endpoint
- `lib/auth.ts`, `proxy.ts`, `app/login/` — the password gate
- `app/cards/page.tsx`, `components/CardSearch.tsx` — manual card search
- `lib/cardComparison.ts` — eBay listings vs. PriceCharting reference comparison + profit filtering
- `lib/sources/ebay.ts` — eBay listings/browse + the `CardCategory` type
- `lib/sources/pricecharting.ts` — the PriceCharting/SportsCardsPro lookup (relevance-scored product search)
- `lib/db.ts` — Upstash Redis: watchlist, saved finds, My Picks, Mismatches, dismissed-ids, favorites
- `components/CardWatchlist.tsx` — watchlist manager + saved-finds review UI
- `app/api/cards/confirmed/route.ts`, `mismatches/route.ts` — My Picks / Mismatches endpoints
- `app/api/cards/watchlist/bulk/route.ts` — bulk-add endpoint (no immediate check)
- `app/api/cards/check-watchlist/route.ts` — the watchlist check endpoint
- `.github/workflows/check-watchlist.yml` — the every-30-min GitHub Action (re-enabled)
- `lib/cardDiscovery.ts` — browses eBay live listings for deals with no name given
- `app/api/cards/discover/route.ts`, `.github/workflows/discover-deals.yml` — the Discover run (schedule currently disabled)
- `components/PlayerSearch.tsx`, `lib/playerSearch.ts` — price-banded player browse + peer-listing check
- `app/api/cards/player-search/route.ts`, `app/api/cards/peer-check/route.ts` — their endpoints
- `components/CardFavorites.tsx`, `app/api/cards/favorites/route.ts` — the shared star/favorite list (Player Search, Auction Sniper, and Electronics Search all feed it)
- `components/AuctionSnipe.tsx`, `lib/auctionSnipe.ts` — live auctions ending soonest, checked against PriceCharting
- `app/api/cards/auctions/route.ts` — its endpoint
- `lib/resaleProfit.ts` — estimated resale profit after eBay's real selling fee and shipping cost (cards' 13.25% rate and Electronics Search's 13.6% rate are separate functions)
- `lib/cardKeywords.ts` — rewrites a raw eBay title into a short, targeted search query (used for eBay's own keyword search only)
- `app/electronics/page.tsx`, `components/ElectronicsSearch.tsx`, `lib/electronicsSearch.ts` — Electronics Search: any electronics vs. its own real sold-comps average
- `app/api/electronics/search/route.ts` — its endpoint
- `lib/electronicsPricing.ts` — the sold-comps lookup + filters shared by Electronics Search and Electronics Auction Sniper
- `components/ElectronicsAuctionSnipe.tsx`, `lib/electronicsAuctionSnipe.ts` — Electronics Auction Sniper: live electronics auctions vs. sold comps
- `app/api/electronics/auctions/route.ts` — its endpoint
- `lib/sources/ebay.ts`'s `searchAnyListings`/`searchAnyAuctionListings` — the category-unrestricted eBay searches Electronics Search/Electronics Auction Sniper use, alongside the card-category-scoped `searchListings`/`searchAuctionListings`
- `lib/sources/soldComps.ts` — the sold-comps lookup (needs `SOLD_COMPS_API_KEY`), Electronics Search/Electronics Auction Sniper only
