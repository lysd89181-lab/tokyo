importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js");

firebase.initializeApp({
  apiKey: "AIzaSyDn1JGRcu86y4uqevA8XP_SKzoWVrWOf5k",
  authDomain: "multitenant-a04d8.firebaseapp.com",
  projectId: "multitenant-a04d8",
  storageBucket: "multitenant-a04d8.firebasestorage.app",
  messagingSenderId: "1068100234025",
  appId: "1:1068100234025:web:73ac045bdd30d20ddfa538"
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  const title = payload.notification?.title || payload.data?.title || "TOKYO — إشعار جديد";
  const body = payload.notification?.body || payload.data?.body || "يوجد تحديث جديد في المنصة";
  const url = payload.data?.url || "/";

  self.registration.showNotification(title, {
    body,
    icon: "/tokyo-mark.png",
    badge: "/tokyo-mark.png",
    data: { url },
    vibrate: [200, 100, 200]
  });
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "/";
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      if (clients.openWindow) return clients.openWindow(targetUrl);
    })
  );
});
