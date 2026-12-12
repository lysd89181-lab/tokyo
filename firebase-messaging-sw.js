// عامل خدمة إشعارات الإدارة. الإشعار نفسه يعرضه Firebase من حقل webpush.notification
// اللي يبعته الخادم، والضغط عليه يفتح الرابط في fcm_options.link.
importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js");

firebase.initializeApp({
  apiKey: "AIzaSyDn1JGRcu86y4uqevA8XP_SKzoWVrWOf5k",
  projectId: "multitenant-a04d8",
  messagingSenderId: "1068100234025",
  appId: "1:1068100234025:web:73ac045bdd30d20ddfa538"
});

firebase.messaging();
