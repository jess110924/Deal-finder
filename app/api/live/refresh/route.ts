import { NextRequest, NextResponse } from "next/server";
import { getLiveFeed, recordTimerRun } from "@/lib/liveFeed";

export const maxDuration = 60;

// Called every 5 minutes by a scheduler (see "Checking around the clock" in
// README.md) so deals keep being collected with no page open. It has no
// session cookie, so proxy.ts lets it through and it checks the secret here.
export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET is not set." }, { status: 500 });
  }
  if (request.headers.get("x-cron-secret") !== secret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  await recordTimerRun();
  try {
    const { fetchedAt, deals, results, flipError } = await getLiveFeed({ fromTimer: true });
    return NextResponse.json({
      fetchedAt,
      deals: deals.length,
      flips: deals.filter((d) => d.flip?.isFlip).length,
      failedSources: results.filter((r) => !r.ok).map((r) => r.name),
      flipError,
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
