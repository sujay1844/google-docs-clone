import { forgetSent } from "./storage";

const CACHE = "pages";
const { user } = document.documentElement.dataset;

// Lets pages that were opened before open without a connection, see priv/static/sw.js.
const keepThisPage = async () => {
  const assets = [...document.querySelectorAll("script[src], link[rel=stylesheet]")];
  const cache = await caches.open(CACHE);
  await cache.addAll([location.pathname, ...assets.map(({ src, href }) => src || href)]);
};

export const forgetPage = async () => {
  if ("caches" in globalThis) await (await caches.open(CACHE)).delete(location.pathname);
};

// Someone else can use this browser after a login expired, without logging out.
const forgetOtherUser = async () => {
  const before = localStorage.getItem("user") ?? user;
  localStorage.setItem("user", user);
  if (before === user) return false;
  await Promise.all([caches.delete(CACHE), forgetSent()]);
  return true;
};

if (isSecureContext && "serviceWorker" in navigator) {
  // The page that registers it for the first time was loaded without it.
  const isFirst = !navigator.serviceWorker.controller;
  const showsMessage = document.querySelector("[data-once]");
  Promise.all([forgetOtherUser(), navigator.serviceWorker.register("/sw.js")])
    .then(([isOther]) => (isFirst || isOther || showsMessage) && keepThisPage())
    .catch((error) => console.warn("This page can't be opened offline:", error));
}
