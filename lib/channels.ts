import type { Deal } from "@/lib/types";
import type { FlipCheck } from "@/lib/flipCheck";

// A deal as shown on /live: the aggregated deal plus when this app first
// saw it (which orders the channel) and its eBay check, if one has run.
export type LiveDeal = Deal & {
  firstSeenAt: string;
  topic: TopicId;
  isLikelyPriceError: boolean;
  alerted?: boolean; // a push alert has gone out for it
  flip?: FlipCheck;
};

export type TopicId =
  | "pc-parts"
  | "gaming"
  | "electronics"
  | "sneakers"
  | "collectibles"
  | "tools"
  | "home"
  | "freebies"
  | "travel-food"
  | "other";

export type ChannelId = "flips" | "price-errors" | "restocks" | "social" | "all-deals" | "amazon" | TopicId;

export const CHANNEL_GROUPS: { label: string; channels: { id: ChannelId; about: string }[] }[] = [
  {
    label: "Snag these",
    channels: [
      { id: "flips", about: "Estimated eBay profit of $10+ and 20%+, from asking prices" },
      { id: "price-errors", about: "Reported price errors and 80%+ off. Stores may cancel errors" },
      { id: "restocks", about: "Consoles, cards and other items back in stock" },
      { id: "social", about: "Posts from deal accounts on Bluesky, and X once it's connected" },
      { id: "all-deals", about: "Everything, as it comes in" },
    ],
  },
  {
    label: "Categories",
    channels: [
      { id: "electronics", about: "Phones, audio, TVs, cameras, laptops" },
      { id: "pc-parts", about: "GPUs, CPUs, storage, monitors" },
      { id: "gaming", about: "Games, consoles, controllers" },
      { id: "sneakers", about: "Shoes, clothing, watches" },
      { id: "collectibles", about: "LEGO, cards, toys, figures" },
      { id: "tools", about: "Power tools, garage, outdoor" },
      { id: "home", about: "Kitchen, appliances, home" },
      { id: "amazon", about: "Amazon price drops from Keepa" },
      { id: "freebies", about: "Free stuff and free games" },
      { id: "travel-food", about: "Flights, restaurants, groceries" },
      { id: "other", about: "Everything that fits nowhere else" },
    ],
  },
];

// First match wins, so narrower topics come before broader ones ("gaming
// monitor" is PC gear, "LEGO Mario" is a collectible rather than a game).
const TOPIC_PATTERNS: [TopicId, RegExp][] = [
  ["collectibles", /\b(lego|pok[eé]mon|trading cards?|funko|hot wheels|action figures?|collectibles?|amiibo|squishmallows?|barbie|nerf|playmobil|toys?|board games?|plush)\b/i],
  ["pc-parts", /\b(gpu|cpu|rtx ?\d+|radeon|geforce|ryzen|motherboard|ssd|nvme|ddr[45]|power supply|psu|pc case|hard drive|hdd|monitor|mechanical keyboard|gaming pc|desktop)\b/i],
  ["gaming", /\b(ps[45]|playstation|xbox|nintendo|switch 2|steam deck|video games?|dualsense|joy-?con|gaming headset|controller|steam key|pc digital)\b/i],
  ["sneakers", /\b(sneakers?|shoes?|boots?|sandals?|nike|adidas|new balance|asics|jordan|hoka|crocs|jacket|hoodie|t-?shirts?|jeans|pants|shorts|socks|clothing|apparel|seiko|tissot|citizen|casio|wrist ?watch|sunglasses|backpack)\b/i],
  ["electronics", /\b(iphone|ipad|macbook|airpods|apple watch|galaxy|pixel|laptop|chromebook|tablet|headphones?|earbuds?|speakers?|soundbar|[oq]led|tv|roku|camera|lens|drone|router|wi-?fi|mesh|charger|power bank|usb-?c|smart ?watch|printer|projector|kindle|echo|electronics?|bluetooth|power station)\b/i],
  ["tools", /\b(dewalt|milwaukee|ryobi|makita|ridgid|craftsman|bosch|drill|impact driver|wrench|socket set|saw|tool ?(set|kit|box)?|tools|generator|pressure washer|mower|grill|camping|tent|cooler|flashlight|tires?|motor oil)\b/i],
  ["home", /\b(kitchen|cookware|dutch oven|skillet|knife|knives|air fryer|instant pot|blender|mixer|espresso|coffee maker|vacuum|roomba|mattress|pillow|sheets?|towels?|furniture|chair|desk|lamp|bulbs?|microwave|refrigerator|washer|dryer|humidifier|purifier|heater|fan|storage|bed frame|water bottle|thermometer|detergent|tissues)\b/i],
  ["travel-food", /\b(flights?|airlines?|roundtrip|hotels?|cruise|restaurant|pizza|burger|grocery|groceries|snacks?|coffee|cereal|candy|chocolate|protein|doordash|uber eats)\b/i],
  ["sneakers", /\b(watch|(wo)?men'?s)\b/i], // last: most other watches and clothing
];

const PRICE_ERROR_PATTERN = /\b(price (error|mistake|glitch)|pricing (error|mistake)|misprice[d]?|glitch(ed)? price)\b/i;
const PRICE_ERROR_MIN_DISCOUNT = 80;
const RESTOCK_PATTERN = /\b(restock(ed)?|back in stock|msrp drop)\b/i;
const SOCIAL_SOURCES = new Set(["bluesky", "x"]);
const FREE_SOURCES = new Set(["freebies", "free-games-cheapshark", "free-games-epic"]);

export const isSocial = (deal: Deal): boolean => SOCIAL_SOURCES.has(deal.source);

export function topicFor(deal: Deal): TopicId {
  if (FREE_SOURCES.has(deal.source) || deal.price === 0) return "freebies";
  if (deal.source === "flightdeal") return "travel-food";
  // The title alone decides first: descriptions mention unrelated products.
  const match = TOPIC_PATTERNS.find(([, pattern]) => pattern.test(deal.title));
  if (match) return match[0];
  if (deal.source === "pc-parts") return "pc-parts";
  if (deal.source === "video-games") return "gaming";
  if (deal.source === "electronics") return "electronics";
  if (deal.source === "food-grocery") return "travel-food";
  return "other";
}

export function isReportedPriceError(deal: Deal): boolean {
  return PRICE_ERROR_PATTERN.test(deal.title);
}

export function isLikelyPriceError(deal: Deal): boolean {
  if (isReportedPriceError(deal)) return true;
  // A free item is a freebie, not an error.
  return (deal.price ?? 0) > 0 && (deal.discountPercent ?? 0) >= PRICE_ERROR_MIN_DISCOUNT;
}

export function isInChannel(deal: LiveDeal, channel: ChannelId): boolean {
  switch (channel) {
    case "all-deals":
      return true;
    case "flips":
      return deal.flip?.isFlip ?? false;
    case "price-errors":
      return deal.isLikelyPriceError;
    case "restocks":
      return RESTOCK_PATTERN.test(deal.title);
    case "social":
      return isSocial(deal);
    case "amazon":
      return deal.source === "keepa";
    default:
      return deal.topic === channel;
  }
}
