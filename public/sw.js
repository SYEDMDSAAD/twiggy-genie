// Runs in the background of an installed Twiggy. A push is only a nudge: what to show comes from Twiggy itself.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  const unknown = { title: "Twiggy Genie", body: "Something needs you. Tap to open.", url: "/" };
  event.waitUntil(
    fetch("/api/notice", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : unknown))
      .catch(() => unknown)
      .then((n) =>
        self.registration.showNotification(n.title, {
          body: n.body,
          icon: "/icon-192.png",
          badge: "/icon-192.png",
          tag: "twiggy", // a newer one replaces the old one
          renotify: true,
          data: n.url,
        }),
      ),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data || "/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then((open) => {
      const tab = open.find((c) => "navigate" in c);
      return tab ? tab.focus().then(() => tab.navigate(url)) : self.clients.openWindow(url);
    }),
  );
});
