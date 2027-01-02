// Browser side of phone and desktop alerts. See lib/livePush.ts for the server.

export function isPushSupported(): boolean {
  // iOS has these only once the page is opened from the home screen.
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export async function pushSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64url.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

async function request(method: "GET" | "POST" | "DELETE", body?: unknown): Promise<{ publicKey?: string }> {
  const res = await fetch("/api/live/push", {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (res.redirected) throw new Error("you've been signed out. Reload the page to sign in again.");
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? `request failed: ${res.status}`);
  return json;
}

export async function turnOnPush(): Promise<void> {
  // Asked first: Safari only allows the question right after a tap.
  if ((await Notification.requestPermission()) !== "granted") {
    throw new Error("notifications are blocked for this site. Allow them in your browser or phone settings.");
  }
  await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  const registration = await navigator.serviceWorker.ready;
  const { publicKey } = await request("GET");
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey!) }));
  await request("POST", subscription.toJSON());
}

export async function turnOffPush(): Promise<void> {
  const subscription = await pushSubscription();
  if (!subscription) return;
  await subscription.unsubscribe();
  await request("DELETE", { endpoint: subscription.endpoint });
}
