import { NextRequest, NextResponse } from "next/server";
import { getLiveFeed, lastTimerRun } from "@/lib/liveFeed";

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  try {
    const snapshot = await getLiveFeed({ manual: request.nextUrl.searchParams.has("manual") });
    // X's paging state stays on the server.
    return NextResponse.json({ ...snapshot, x: undefined, timerAt: await lastTimerRun() }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
