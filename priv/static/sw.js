// Keeps pages for when there's no connection. With one, pages always come from the
// server. Documents themselves are kept by storage.js.
const CACHE = "pages";
const MAX_ENTRIES = 400;
const SLOW_MS = 5000;

const canKeep = ({ method, url }) => {
  const { origin, pathname, search } = new URL(url);
  return (
    method === "GET" &&
    origin === location.origin &&
    (pathname.startsWith("/assets/") ||
      (search === "" && /^\/(document\/[^/]+|images\/[^/]+)?$/.test(pathname)))
  );
};

const offlinePage = () =>
  new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
     <title>You're offline</title><body style="font: 1.1rem system-ui; max-width: 28rem; margin: 20vh auto; padding: 1rem">
     <h1>You're offline</h1><p>Without a connection you can open <a href="/">your documents</a>
     that you opened on this device before.</p>`,
    { status: 503, headers: { "content-type": "text/html" } },
  );

const keep = async (request, response) => {
  const cache = await caches.open(CACHE);
  if (response.status === 404) await cache.delete(request);
  if (!response.ok) return;
  await cache.delete(request); // So that the oldest come first
  await cache.put(request, response);
  const entries = await cache.keys();
  await Promise.all(entries.slice(0, Math.max(entries.length - MAX_ENTRIES, 0)).map((old) => cache.delete(old)));
};

// Files with a version in their address never change, and are gone after the next release.
const isFinal = ({ url }) => new URL(url).search === "?vsn=d";

const load = async (event) => {
  const { request } = event;
  const kept = await caches.match(request, { ignoreVary: true });
  if (kept && isFinal(request)) return kept;

  const fetched = fetch(request).then((response) => {
    if (response.status >= 500) throw new Error("The server is down");
    event.waitUntil(keep(request, response.clone()));
    return response;
  });
  event.waitUntil(fetched.catch(() => {}));

  if (!kept) return fetched.catch((error) => (request.mode === "navigate" ? offlinePage() : Promise.reject(error)));
  const slow = new Promise((resolve) => setTimeout(resolve, SLOW_MS, kept));
  return Promise.race([fetched.catch(() => kept), slow]);
};

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(clients.claim()));
self.addEventListener("fetch", (event) => {
  if (canKeep(event.request)) event.respondWith(load(event));
});
