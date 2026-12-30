import { NextRequest, NextResponse } from "next/server";
import { getLiveFeed } from "@/lib/liveFeed";

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  try {
    const snapshot = await getLiveFeed({ manual: request.nextUrl.searchParams.has("manual") });
    return NextResponse.json(snapshot, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
