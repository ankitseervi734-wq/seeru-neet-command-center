importScripts('https://www.gstatic.com/firebasejs/13.0.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/13.0.0/firebase-messaging-compat.js');
firebase.initializeApp({
  apiKey: "AIzaSyAo1prO0GmjW8BLovnCUbnWIQ6908ysCKE",
  authDomain: "seeru-2e819.firebaseapp.com",
  projectId: "seeru-2e819",
  storageBucket: "seeru-2e819.firebasestorage.app",
  messagingSenderId: "590810576941",
  appId: "1:590810576941:web:fe877386c5a12d352de0a4",
  measurementId: "G-2F0R5FFRVD"
});
const seeruMessaging=firebase.messaging();
seeruMessaging.onBackgroundMessage(payload=>{
  const title=payload.notification?.title||'SEERU';
  const options={
    body:payload.notification?.body||'You have a new study update.',
    icon:'./SEERU_GitHub_Pages_Upload/icons/icon-192.png',
    badge:'./SEERU_GitHub_Pages_Upload/icons/icon-192.png',
    data:payload.data||{}
  };
  return self.registration.showNotification(title,options);
});
const CACHE_NAME = 'seeru-study-partner-v26';
const APP_FILES = [
  './',
  './index.html',
  './manifest.webmanifest',
  './seeru-icon.svg',
  './SEERU_GitHub_Pages_Upload/icons/icon-192.png',
  './SEERU_GitHub_Pages_Upload/icons/icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).then(response => {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put('./index.html', copy));
      return response;
    }).catch(() => caches.match('./index.html')));
    return;
  }
  event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request)));
});
