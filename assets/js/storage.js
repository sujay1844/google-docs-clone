import { clientId } from "./identity";

// What every tab knows about its document, kept in the browser. When a tab closes with
// edits that weren't sent, the next one that opens the document continues with them.
export const canKeep = isSecureContext && "locks" in navigator && "indexedDB" in globalThis;

const TAKE_TIMEOUT_MS = 3000;
const tabLock = (id) => `tab-${id}`;
let saving = canKeep;

const promise = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const openDatabase = () => {
  const request = indexedDB.open("documents", 1);
  request.onupgradeneeded = () =>
    request.result.createObjectStore("tabs", { keyPath: "id" }).createIndex("document", "document");
  return promise(request);
};
let database = null;
const store = async (mode) => {
  database ??= openDatabase();
  return (await database).transaction("tabs", mode).objectStore("tabs");
};

export const saveTab = async (state) => {
  if (saving) await promise((await store("readwrite")).put({ ...state, id: clientId, at: Date.now() }));
};

export const forgetTab = async (id) => {
  if (canKeep) await promise((await store("readwrite")).delete(id));
};

export const stopSaving = ({ forget }) => {
  saving = false;
  if (forget) forgetTab(clientId);
};

// Other tabs leave alone what belongs to an open tab.
const holdLock = (id) =>
  new Promise((resolve) => {
    navigator.locks.request(tabLock(id), () => {
      resolve();
      return new Promise(() => {}); // Until this tab closes
    });
  });

const startTimeout = (delay) => {
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(() => controller.abort(new Error("The browser's storage doesn't respond")), delay);
  const expired = new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  return { signal, expired, cancel: () => clearTimeout(timer) };
};

// Takes over what closed tabs left behind for this document. `own` is the state to
// continue with here, if there is one that's worth it. `others` still have edits to send.
export const takeClosedTabs = async ({ document, user, revision }) => {
  if (!canKeep) return { others: [] };
  await holdLock(clientId);

  // The document has to open even when the browser's storage doesn't respond.
  const { signal, ...timeout } = startTimeout(TAKE_TIMEOUT_MS);
  const taken = navigator.locks.request(`take-${document}`, { signal }, async () => {
    const { held } = await navigator.locks.query();
    const open = new Set(held.map(({ name }) => name));
    const tabs = await promise((await store("readonly")).index("document").getAll(document));
    const closed = tabs
      .filter((tab) => !open.has(tabLock(tab.id)))
      // Not another person's, but edits from before logging in are fine.
      .filter((tab) => tab.user === null || tab.user === user)
      .sort((a, b) => b.at - a.at);

    const unsent = closed.filter(({ unsent }) => unsent.pending);
    const own = unsent[0] ?? closed.find((tab) => tab.revision > revision);
    const others = unsent.filter((tab) => tab !== own);
    await Promise.all(others.map(({ id }) => holdLock(id)));

    const kept = await store("readwrite");
    signal.throwIfAborted();
    timeout.cancel(); // From here on, the edits are ours
    if (own) kept.put({ ...own, id: clientId });
    closed.filter((tab) => !others.includes(tab)).forEach(({ id }) => kept.delete(id));
    await new Promise((resolve, reject) => {
      kept.transaction.oncomplete = resolve;
      kept.transaction.onabort = reject;
    });
    return { own, others };
  });
  return Promise.race([taken, timeout.expired]);
};
