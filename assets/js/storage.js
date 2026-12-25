import { clientId } from "./identity";

// What every tab knows about its document, kept in the browser. When a tab closes with
// edits that weren't sent, the next one that opens the document continues with them.
export const canKeep = isSecureContext && "locks" in navigator && "indexedDB" in globalThis;

const TIMEOUT_MS = 3000;
const tabLock = (id) => `tab-${id}`;
let saving = canKeep;

const promise = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

let database = null;
const openDatabase = async () => {
  const request = indexedDB.open("documents", 1);
  request.onupgradeneeded = () =>
    request.result.createObjectStore("tabs", { keyPath: "id" }).createIndex("document", "document");
  const opened = await promise(request);
  opened.onclose = () => (database = null); // When someone clears the browser's storage
  return opened;
};
const store = async (mode) => {
  try {
    database ??= openDatabase();
    return (await database).transaction("tabs", mode).objectStore("tabs");
  } catch (error) {
    database = null;
    throw error;
  }
};

const startTimeout = (delay) => {
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(() => controller.abort(new Error("The browser's storage doesn't respond")), delay);
  const expired = new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  return { signal, expired, cancel: () => clearTimeout(timer) };
};
const inTime = async (work) => {
  const { expired, cancel } = startTimeout(TIMEOUT_MS);
  await Promise.race([work, expired]).finally(cancel);
  return work;
};

const isUnsent = ({ unsent, title }) => Boolean(unsent.pending) || typeof title === "string";

const put = async (state) => promise((await store("readwrite")).put(state));
export const saveTab = async (state) => {
  if (saving) await inTime(put({ ...state, id: clientId, at: Date.now() }));
};

export const updateTab = async (id, changes) => {
  const kept = await store("readwrite");
  const tab = await promise(kept.get(id));
  if (tab) await promise(kept.put({ ...tab, ...changes }));
};

export const forgetTab = async (id) => {
  if (canKeep) await promise((await store("readwrite")).delete(id));
};

export const stopSaving = ({ forget }) => {
  saving = false;
  if (forget) forgetTab(clientId);
};

const allTabs = async () => (canKeep ? promise((await store("readonly")).getAll()) : []);

export const unsentDocuments = async () =>
  new Set((await inTime(allTabs())).filter(isUnsent).map(({ document }) => document));

// Removes what other tabs kept, of one document or all, except for edits that weren't sent.
export const forgetSent = async (document) => {
  const tabs = await allTabs();
  const sent = tabs.filter((tab) => tab.id !== clientId && !isUnsent(tab) && (!document || tab.document === document));
  await Promise.all(sent.map(({ id }) => forgetTab(id)));
};

// Other tabs leave alone what belongs to an open tab.
const holdLock = (id) =>
  new Promise((resolve) => {
    navigator.locks.request(tabLock(id), () => {
      resolve();
      return new Promise(() => {}); // Until this tab closes
    });
  });

// Takes over what closed tabs left behind for this document. `own` is the state to
// continue with here, if there is one that's worth it. `others` still have edits to send.
// `title` is one that wasn't sent.
export const takeClosedTabs = async ({ document, user, revision, canEdit }) => {
  if (!canKeep) return { others: [] };
  await holdLock(clientId);

  // The document has to open even when the browser's storage doesn't respond.
  const { signal, ...timeout } = startTimeout(TIMEOUT_MS);
  const taken = navigator.locks.request(`take-${document}`, { signal }, async () => {
    const { held } = await navigator.locks.query();
    const open = new Set(held.map(({ name }) => name));
    const tabs = await promise((await store("readonly")).index("document").getAll(document));
    const closed = tabs
      .filter((tab) => !open.has(tabLock(tab.id)))
      // Not another person's, but edits from before logging in are fine.
      .filter((tab) => tab.user === null || tab.user === user)
      // Edits wait until this person can edit again.
      .filter((tab) => canEdit || !isUnsent(tab))
      .sort((a, b) => b.at - a.at);

    const unsent = closed.filter(({ unsent }) => unsent.pending);
    const own = unsent[0] ?? closed.find((tab) => tab.revision > revision);
    const others = unsent.filter((tab) => tab !== own);
    const title = closed.map(({ title }) => title).find((title) => typeof title === "string");
    await Promise.all(others.map(({ id }) => holdLock(id)));

    const kept = await store("readwrite");
    signal.throwIfAborted();
    timeout.cancel(); // From here on, the edits are ours
    if (own) kept.put({ ...own, id: clientId, title });
    others.forEach((tab) => kept.put({ ...tab, title: null }));
    closed.filter((tab) => !others.includes(tab)).forEach(({ id }) => kept.delete(id));
    await new Promise((resolve, reject) => {
      kept.transaction.oncomplete = resolve;
      kept.transaction.onabort = reject;
    });
    return { own, others, title };
  });
  return Promise.race([taken, timeout.expired]);
};
