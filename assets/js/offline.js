// Lets pages that were opened before open without a connection, see priv/static/sw.js.
const keepThisPage = async () => {
  const assets = [...document.querySelectorAll("script[src], link[rel=stylesheet]")];
  const cache = await caches.open("pages");
  await cache.addAll([location.pathname, ...assets.map(({ src, href }) => src || href)]);
};

if (isSecureContext && "serviceWorker" in navigator) {
  // The page that registers it for the first time was loaded without it.
  const isFirst = !navigator.serviceWorker.controller;
  navigator.serviceWorker
    .register("/sw.js")
    .then(() => isFirst && keepThisPage())
    .catch((error) => console.warn("This page can't be opened offline:", error));
}
