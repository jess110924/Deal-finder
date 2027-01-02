import { NextRequest, NextResponse } from "next/server";
import { getPublicKey, isValidSubscription, removeSubscription, saveSubscription, sendTest } from "@/lib/livePush";

const failure = (err: unknown) => NextResponse.json({ error: (err as Error).message }, { status: 500 });

export async function GET() {
  try {
    return NextResponse.json({ publicKey: await getPublicKey() });
  } catch (err) {
    return failure(err);
  }
}

// Saves this device and sends it a test alert, so turning alerts on proves
// that they work.
export async function POST(request: NextRequest) {
  const subscription = await request.json().catch(() => null);
  if (!isValidSubscription(subscription)) {
    return NextResponse.json({ error: "That isn't a valid alert subscription." }, { status: 400 });
  }
  try {
    await saveSubscription(subscription);
    await sendTest(subscription);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err);
  }
}

export async function DELETE(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (typeof body?.endpoint !== "string") return NextResponse.json({ error: "Missing endpoint." }, { status: 400 });
  try {
    await removeSubscription(body.endpoint);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err);
  }
}
