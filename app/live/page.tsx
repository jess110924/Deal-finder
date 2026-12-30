import type { Metadata } from "next";
import LiveDeals from "@/components/LiveDeals";

export const metadata: Metadata = { title: "Live deals" };

export default function LivePage() {
  return <LiveDeals />;
}
