import type { RawDeal } from "@/lib/types";

// Turns a social post into a deal. Posts are written for people, so this
// only takes a price when the headline has exactly one: a post listing
// several items or platforms would otherwise pair a product with the wrong
// price, and a wrong cost is the easiest way to invent a profit.

const FOREIGN_PATTERN = /🇨🇦|🇬🇧|🇪🇺|🇦🇺|\bCAD\b|\bAUD\b|[£€]|amazon[.․](ca|co[.․]uk|de)\b/u;
const DEAL_PATTERN = /\$\d|\d% off|\brestock|\bback in stock\b|\bfree\b|\bprice (error|mistake|glitch)/i;
const COMPARISON_PRICE_PATTERN =
  /\b(?:was|reg(?:ular)?|normally|msrp|list|orig(?:inally)?|save|under|over|below|from)\b\W{0,3}\$[\d,.]+|\d% off \$[\d,.]+|\$[\d,.]+\s*(?:off|less|under|below)\b/gi;
const PERCENT_OFF_LIST_PATTERN = /(\d{1,2})% off \$(\d[\d,]*(?:\.\d+)?)/i; // "is $6.99 at Scheels, 30% off $9.99"
const MAX_TITLE = 180;

function cleanLine(line: string): string {
  return line
    .replace(/https?:\/\/\S+/g, "")
    .replace(/(?<!\S)(?:www\.)?[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}[/?]\S*/gi, "") // links shown without https
    .replace(/(?<!\S)#\w+/g, "")
    .replace(/\*ad\b|\bAD\s*$/g, "")
    .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function amounts(text: string): number[] {
  const found = text.replace(COMPARISON_PRICE_PATTERN, " ").matchAll(/\$(\d[\d,]*(?:\.\d+)?)/g);
  return [...new Set([...found].map((m) => Number(m[1].replace(/,/g, ""))))];
}

/** Puts the layouts that deal bots use into the usual "Product $price at Store". */
function headline(lines: string[]): { title: string; rest: string[] } {
  const [first, second, ...others] = lines;

  // "Best Buy [$680.00, $569.95/45.60% off]: Apple iPhone ..."
  const bracket = /^([^[]{2,40}?)\s*\[(\$[\d,.]*\d)[^\]]*\]:\s*(.+)$/.exec(first);
  if (bracket) return { title: `${bracket[3]} ${bracket[2]} at ${bracket[1]}`, rest: lines.slice(1) };

  // "Restock at 11:31 AM ET: Xbox Series X, $749.99 USD at Best Buy US"
  const restock = /^Restock at [^:]+:\d\d[^:]*:\s*(.+)$/i.exec(first);
  if (restock) return { title: `Restock: ${restock[1].replace(/,?\s*(\$[\d,.]+) USD/, " $1")}`, rest: lines.slice(1) };

  // "Now: $49.99 (Was: $109.99)" above the product
  const now = /^Now:\s*(\$[\d,.]*\d)/i.exec(first);
  if (now && second) return { title: `${second} ${now[1]}`, rest: [first, ...others] };

  // "MSRP Drop · Shop" above "Product ($66.99)"
  const drop = /^MSRP Drop · (?:\d+ New at )?(.+)$/i.exec(first);
  if (drop && second) {
    const products = lines.slice(1).filter((l) => l.includes("$"));
    return { title: `MSRP drop: ${products.join(", ").replace(/\((\$[\d,.]+)\)/g, "$1")} at ${drop[1]}`, rest: [] };
  }
  return { title: first, rest: lines.slice(1) };
}

export function parseSocialPost(
  text: string
): Pick<RawDeal, "title" | "description" | "price" | "originalPrice" | "discountPercent"> | null {
  if (FOREIGN_PATTERN.test(text) || !DEAL_PATTERN.test(text)) return null;
  const lines = text.split("\n").map(cleanLine).filter((l) => /\p{L}/u.test(l));
  if (lines.length === 0) return null;
  const { title, rest } = headline(lines);
  const prices = amounts(title);
  const offList = PERCENT_OFF_LIST_PATTERN.exec(title);
  return {
    title: title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1)}…` : title,
    description: rest.join(" ") || null,
    price: prices.length === 1 ? prices[0] : null,
    originalPrice: offList ? Number(offList[2].replace(/,/g, "")) : null,
    discountPercent: offList ? Number(offList[1]) : null,
  };
}
