import { canEdit, canOpen, pauseEditing } from "./access";
import { channel, connect as openSocket, join } from "./document_socket";
import { clientId } from "./identity";
import { canKeep, forgetTab, saveTab, takeClosedTabs, updateTab } from "./storage";
import { Sync } from "./sync";
import { startTitle, syncTitle, unsentTitle } from "./title";

const KEEP_DELAY_MS = 250;

const status = document.getElementById("status");

const decodeBase64 = (text) =>
  new TextDecoder().decode(Uint8Array.from(atob(text), (char) => char.charCodeAt(0)));

// Loads the document of this page, and keeps it in step with the server and with what
// this browser keeps for when it's closed.
//   type        how its changes work, see sync.js
//   load        shows the contents
//   contents    gives them
//   apply       makes a change that someone else made
//   busy        a promise when changes have to wait, for example for a character that's being typed
//   onOperation after every change on the server, also our own
//   onSaved     when the server has our edits so far
//   onSynced    after every connection, with what isn't in the changes
//   onEnter     when someone leaves the title with the Enter key
export const openSession = async ({ type, load, contents, apply, busy = () => null, onOperation, onSaved, onSynced, onEnter }) => {
  let keepTimer = null;
  let isKept = canKeep;

  const showStatus = () => {
    status.dataset.saved = sync.saved;
    if (!channel.canPush()) status.textContent = isKept ? "Offline, kept on this device" : "Offline";
    else status.textContent = sync.saved ? "Saved" : "Saving…";
  };

  const keep = () => {
    clearTimeout(keepTimer);
    keepTimer = null;
    const { document_id, user_id } = window.props;
    const { revision, unsent } = sync;
    saveTab({ document: document_id, user: user_id, revision, unsent, contents: contents(), title: unsentTitle() })
      .then(() => true, () => false)
      .then((succeeded) => {
        isKept = succeeded;
        showStatus();
      });
  };
  const keepSoon = () => (keepTimer ??= setTimeout(keep, KEEP_DELAY_MS));

  const { own, others, title } = await takeClosedTabs({
    document: window.props.document_id,
    user: window.props.user_id,
    revision: window.props.revision,
    canEdit: canEdit(),
  }).catch((error) => {
    console.warn("Couldn't look for edits that weren't sent:", error);
    return { others: [] };
  });

  const send = (operation) => channel.canPush() && channel.push("operation", operation);
  const sync = new Sync({
    type,
    revision: own?.revision ?? window.props.revision,
    unsent: own?.unsent,
    author: clientId,
    send,
    apply: (change, author) => {
      apply(change, author);
      keepSoon();
    },
    onSaved: () => {
      if (sync.saved) keepSoon();
      else keep(); // The next edit is on its way. It must not be sent again with another id
      onSaved();
      showStatus();
    },
  });

  if (canOpen()) load(own?.contents ?? JSON.parse(decodeBase64(window.props.delta)));
  startTitle(title, { onChange: keepSoon, onEnter });

  // Edits from tabs that were closed before they could send them. They arrive here like
  // anyone else's.
  const closedTabs = others.map(({ id, revision, unsent }) => {
    const leave = () => closedTabs.splice(closedTabs.indexOf(tab), 1);
    const forget = () => {
      leave();
      forgetTab(id);
    };
    // The next edit is on its way. It must not be sent again with another id.
    const onSaved = () =>
      tab.saved ? forget() : updateTab(id, { revision: tab.revision, unsent: tab.unsent });
    const tab = new Sync({ type, revision, unsent, author: clientId, send, apply() {}, onSaved });
    return Object.assign(tab, { forget, leave });
  });

  const catchUp = (tab) =>
    channel.push("sync", { revision: tab.revision }).receive("ok", ({ operations }) => {
      operations.forEach((operation) => tab.receive(operation));
      tab.resend();
    });

  const held = []; // Operations that arrived at a bad moment
  const receive = (operation) => {
    const free = busy();
    if (free) {
      held.push(operation);
      if (held.length === 1) free.then(() => held.splice(0).forEach(receive));
      return;
    }
    [...closedTabs].forEach((tab) => tab.receive(operation));
    sync.receive(operation);
    onOperation();
  };

  const connect = () => {
    channel.on("operation", receive);
    channel.onError(showStatus);

    // Runs on every (re)join: fetch what we missed, then resend any unconfirmed edit.
    join.receive("ok", () => {
      closedTabs.forEach(catchUp);
      channel
        .push("sync", { revision: sync.revision })
        .receive("ok", ({ title, operations, ...rest }) => {
          syncTitle(title);
          operations.forEach(receive);
          onSynced(rest);
          keep(); // Once it's sent, what we keep has to be the same edit
          sync.resend();
          onSaved();
          showStatus();
        });
    });

    channel.on("error", ({ reason, id }) => {
      console.error("server rejected operation:", reason);
      const closedTab = closedTabs.find((tab) => tab.pendingId === id);
      // This person may be able to edit again later. Other edits will never be accepted.
      const forget = reason !== "forbidden";
      if (closedTab) return forget ? closedTab.forget() : closedTab.leave();
      pauseEditing({ forget });
    });

    // The last moment when a page is sure to run.
    document.addEventListener("visibilitychange", () => document.hidden && keepTimer && keep());
    addEventListener("beforeunload", (event) => !isKept && !sync.saved && event.preventDefault());
    keepSoon();
    openSocket();
  };

  const onEdit = () => {
    keepSoon();
    showStatus();
  };
  return { sync, onEdit, connect };
};
