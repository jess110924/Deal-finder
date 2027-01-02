import { searchAnyListings, type EbayListing } from "@/lib/sources/ebay";
import { isExcludedListing, buildSoldSearchUrl } from "@/lib/electronicsPricing";
import { estimateElectronicsResaleProfitDollars } from "@/lib/resaleProfit";
import type { Deal } from "@/lib/types";

/**
 * "Could I flip this?" for a retail deal, using eBay's free Browse API.
 * That API only has active listings, so this works from ASKING prices.
 * They run above what things sell for, which is why the expected sale
 * price is the lower quartile and not the average.
 */
export type FlipCheck = {
  status: "estimated" | "no-match";
  query: string;
  soldSearchUrl: string;
  listingCount: number;
  expectedSaleDollars: number | null;
  estimatedProfitDollars: number | null;
  isFlip: boolean;
  // The gap is so large that a wrong match is the likelier explanation.
  needsMatchCheck: boolean;
};

// A flat guess at posting the item to a buyer; shown to the user as one.
export const OUTGOING_SHIPPING_DOLLARS = 10;
const MIN_PROFIT_DOLLARS = 10;
const MIN_PROFIT_RATIO = 0.2;
const MIN_MATCHING_LISTINGS = 4;
const MIN_TOKEN_OVERLAP = 0.7;
const MAX_QUERY_WORDS = 12; // enough to keep a laptop's RAM and storage
const SUSPICIOUS_PRICE_MULTIPLE = 3;

const REFURB_PATTERN = /\b(refurb(ished)?|renewed|open[- ]box|pre-?owned|used)\b/i;

// Titles whose first dollar amount isn't the price of one resellable item.
// A wrong, too-low cost is the easiest way to invent a profit.
const UNUSABLE_TITLE_PATTERN =
  /\$[\d,.]+\s*(?:-|–|to)\s*\$|\$[\d,.]+\s*(off|credit|back|\/|per\b|each when|gift ?card)|\b(save|extra|additional|over|spend)\s+\$|\bup to\b|\bfrom \$|\bstarting (at|from)\b|\bas low as\b|\bgift ?cards?\b|\b(monthly|month|subscription|membership|trial|digital|download|e-?book|kindle edition|steam key|rent(al)?|flights?|round ?trip|airfares?|egc|bonus card|sale on|hotel|tickets?|trade-?in|financing|w\/ activation|select |on steam|steam early access|psn|e-?shop|xbox store|playstation store|ps store|gog|gmg|fanatical|gamebillet|egs)\b/i;

export function canCheckFlip(deal: Pick<Deal, "title" | "price">): boolean {
  return deal.price != null && deal.price >= 5 && deal.price <= 2000 && !UNUSABLE_TITLE_PATTERN.test(deal.title);
}

// A store or promo in front of the product. Other colons are left alone:
// "GMKtec EVO-X2 Mini PC: Ryzen AI Max" names the product before it.
const LEAD_IN_PATTERN =
  /^[^:$]*\b(members?|today only|sale|clearance|deal|price (error|mistake|drop)|factory|apparel|store|outlet|woot!?|restock|msrp drop|(pre|back)-? ?order|amazon|walmart|target|costco|best buy|home depot|lowe'?s|kohl'?s|macy'?s)\b[^:$]{0,20}:\s+/i;

/** The product name on its own, without price, store, shipping and coupon talk. */
export function productQuery(title: string): string {
  return title
    .replace(/[([]([^)\]]*)[)\]]/g, (_, inner) => (/^(#?\w*\d{3,}\w*|ps[45]|switch( 2)?|xbox series x)$/i.test(inner.trim()) ? ` ${inner} ` : " ")) // keep "(71440)" and "(PS5)"
    .replace(LEAD_IN_PATTERN, "")
    .replace(/^(\d+% off:?\s*)?(limited time deal:\s*)?((amazon|walmart|target|best buy|woot|costco) has (the )?)?/i, "")
    .replace(/^\W*\$[\d,.]+\W*/, "") // "$27 Walmart ...", "$64.28* | ..."
    .replace(/,?\s*\b(sz|sizes?)\b.*$/i, "")
    .split(/\s(?:for|just|only|now|at|via|w\/|with code|\+|-|–|—|\|)\s*(?=\$|free\b|prime\b|coupon|code|s&s|amazon\b|walmart\b|target\b|best buy\b|costco\b|woot\b|home depot\b)|\$/i)[0]
    .split(/\s(?:is|are)\s(?:now |down )?(?:back|up|out|available)\b|\sback in stock\b/i)[0]
    .replace(REFURB_PATTERN, " ")
    .replace(/[^\p{L}\p{N}.'"\/-]+/gu, " ")
    .trim()
    .split(/\s+/)
    .slice(0, MAX_QUERY_WORDS)
    .join(" ")
    .replace(/(\s+(w\/|with|for|and|on|in|by|the|of|a|is|are|now|only|just|down|drops?|priced|to|at))+$/i, "");
}

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}.]+/u)
    .map((t) => t.replace(/^\.+|\.+$/g, ""))
    .filter((t) => t.length > 1 || /\d/.test(t));
}

function isSameProduct(queryTokens: string[], listingTitle: string): boolean {
  const found = new Set(tokens(listingTitle));
  // Model numbers and sizes tell products apart, so every one must match.
  if (queryTokens.some((t) => /\d/.test(t) && !found.has(t))) return false;
  return queryTokens.filter((t) => found.has(t)).length / queryTokens.length >= MIN_TOKEN_OVERLAP;
}

function isSameCondition(dealIsRefurb: boolean, condition: string | null): boolean {
  if (!condition) return false;
  return dealIsRefurb ? /refurb|open box|used|pre-owned/i.test(condition) : /^(brand )?new\b(?!.*(defect|imperfect))/i.test(condition);
}

export function evaluateFlip(deal: Pick<Deal, "title" | "price">, listings: EbayListing[]): FlipCheck {
  const query = productQuery(deal.title);
  const queryTokens = tokens(query);
  const cost = deal.price ?? 0;
  const base = { query, soldSearchUrl: buildSoldSearchUrl(query) };
  const refurb = REFURB_PATTERN.test(deal.title);

  const totals =
    queryTokens.length < 2
      ? []
      : listings
          .filter(
            (l) =>
              l.currency === "USD" &&
              l.priceCents > 0 &&
              isSameCondition(refurb, l.condition) &&
              !isExcludedListing(l.title, l.condition) &&
              isSameProduct(queryTokens, l.title)
          )
          .map((l) => (l.priceCents + l.shippingCents) / 100)
          .sort((a, b) => a - b);

  if (totals.length < MIN_MATCHING_LISTINGS) {
    return {
      ...base,
      status: "no-match",
      listingCount: totals.length,
      expectedSaleDollars: null,
      estimatedProfitDollars: null,
      isFlip: false,
      needsMatchCheck: false,
    };
  }

  const expectedSaleDollars = totals[Math.floor((totals.length - 1) / 4)];
  const estimatedProfitDollars =
    estimateElectronicsResaleProfitDollars(cost, 0, expectedSaleDollars) - OUTGOING_SHIPPING_DOLLARS;

  return {
    ...base,
    status: "estimated",
    listingCount: totals.length,
    expectedSaleDollars,
    estimatedProfitDollars,
    isFlip: estimatedProfitDollars >= MIN_PROFIT_DOLLARS && estimatedProfitDollars >= cost * MIN_PROFIT_RATIO,
    needsMatchCheck: expectedSaleDollars > cost * SUSPICIOUS_PRICE_MULTIPLE,
  };
}

/** Throws when eBay can't be reached, so a failure isn't recorded as "no profit". */
export async function checkFlip(deal: Pick<Deal, "title" | "price">): Promise<FlipCheck> {
  const query = productQuery(deal.title);
  if (tokens(query).length < 2) return evaluateFlip(deal, []);
  return evaluateFlip(deal, await searchAnyListings(query, { limit: 50 }));
}
