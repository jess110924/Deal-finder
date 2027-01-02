// Shows deal alerts while the page is closed. It caches nothing.
self.addEventListener("push", (event) => {
  const data = event.data ? event.data.json() : {};
  event.waitUntil(
    self.registration.showNotification(data.title || "New deal", {
      body: data.body || "",
      tag: data.tag,
      icon: "/icon-192.png",
      data: { url: data.url },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/live", self.location.origin);
  const url = /^https?:$/.test(target.protocol) ? target.href : "/live";
  event.waitUntil(self.clients.openWindow(url).catch(() => self.clients.openWindow("/live")));
});
