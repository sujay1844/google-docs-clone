import { drawExtra, rectOf, redraw, stage, store, watchUi } from "./canvas.js";
import { channel } from "../document_socket.js";
import { onArrival, startPeople } from "../people.js";

// Where others are, what they selected, and what they're dragging right now.

const THROTTLE_MS = 40;
const NAME_MS = 4000;

const people = new Map(); // Client id -> { name, color }
const cursors = new Map(); // Client id -> { at, selection, movedAt }
let session = null;
let pointer = null;
let timer = null;
let sentDraft = null;

const send = () => {
  timer = null;
  if (!channel.canPush()) return;
  // Others keep showing a drag until they have the change that it became.
  if (store.draft || session.sync.saved) sentDraft = store.draft;
  channel.push("cursor", { at: pointer && [pointer.x, pointer.y], selection: store.selection.slice(0, 200), draft: sentDraft });
};
const sendSoon = () => (timer ??= setTimeout(send, THROTTLE_MS));

const drawOther = ([id, { at, selection, movedAt }]) => {
  const person = people.get(id);
  if (!person) return [];
  const { name, color } = person;
  const boxes = selection.map((node) => [node, rectOf(node)]).filter(([, box]) => box);
  const outlines = boxes.map(([node, box]) => ({ key: `other-${id}-${node}`, className: "outline other", ...stage.rectToStage(box), color }));
  if (!at) return outlines;
  const { x, y } = stage.toStage({ x: at[0], y: at[1] });
  const isRecent = Date.now() - movedAt < NAME_MS;
  return [...outlines, { key: `cursor-${id}`, className: `cursor ${isRecent ? "" : "quiet"}`, left: x, top: y, text: name, color }];
};
drawExtra(() => [...cursors].flatMap(drawOther));

const forget = (id) => {
  cursors.delete(id);
  store.setOthersDraft(id, null);
  redraw();
};

export const goTo = (id) => {
  const { at, selection } = cursors.get(id) ?? {};
  const box = selection?.map(rectOf).find(Boolean);
  if (at) stage.reveal({ left: at[0], right: at[0] + 1, top: at[1], bottom: at[1] + 1 });
  else if (box) stage.reveal(box);
};

export const startOthers = (opened) => {
  session = opened;
  startPeople({
    onPeople: (list) => {
      list.forEach(({ id, name, color }) => people.set(id, { name, color }));
      redraw();
    },
    onLeave: (id) => {
      people.delete(id);
      forget(id);
    },
    onClick: goTo,
  });
  onArrival(sendSoon);
  channel.on("cursor", ({ id, at, selection, draft }) => {
    const before = cursors.get(id);
    const hasMoved = JSON.stringify(before?.at) !== JSON.stringify(at);
    cursors.set(id, { at, selection, movedAt: hasMoved ? Date.now() : (before?.movedAt ?? 0) });
    store.setOthersDraft(id, draft);
    redraw();
    if (hasMoved) setTimeout(redraw, NAME_MS + 50);
  });
  stage.element.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return;
    pointer = stage.toCanvas(event);
    sendSoon();
  });
  stage.element.addEventListener("pointerleave", () => {
    pointer = null;
    sendSoon();
  });
  store.watch(sendSoon);
  watchUi(sendSoon);
};
export const sendCursor = sendSoon;
