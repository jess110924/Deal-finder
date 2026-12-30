import { NextRequest, NextResponse } from "next/server";
import { checkFlip } from "@/lib/flipCheck";

// "Check eBay" on a deal the automatic pass skipped or hasn't reached.
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const title = typeof body?.title === "string" ? body.title.slice(0, 300).trim() : "";
  const price = Number(body?.price);
  if (!title || !(price > 0)) {
    return NextResponse.json({ error: "A title and a price are required." }, { status: 400 });
  }
  try {
    return NextResponse.json(await checkFlip({ title, price }));
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 502 });
  }
}
