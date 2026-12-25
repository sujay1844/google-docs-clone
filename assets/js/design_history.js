import { drawExtra, rectOf, redraw, stage, store } from "./design/canvas";
import { actions } from "./design/actions";
import { designHistory } from "./design/history";
import "./design/pointer";
import { base, operations, startPlayer } from "./player";
import { Timeline } from "./timeline";

const timeline = new Timeline(base, operations, designHistory);
let changed = null; // { ids, color, name }

// Shows what changed, and who did that.
drawExtra(() => {
  const boxes = (changed?.ids ?? []).map((id) => [id, rectOf(id)]).filter(([, box]) => box);
  const outlines = boxes.map(([id, box]) => ({ key: `by-${id}`, className: "outline other", ...stage.rectToStage(box), color: changed.color }));
  if (boxes.length === 0) return [];
  const { left, top } = stage.rectToStage(boxes[0][1]);
  return [...outlines, { key: "by", className: "by", left, top, text: changed.name, color: changed.color }];
});

startPlayer(timeline, (position, { operation, follow }) => {
  changed = operation && { ids: Object.keys(operation.delta).slice(0, 200), color: operation.color, name: operation.name };
  store.load(timeline.at(position));
  const box = changed?.ids.map(rectOf).find(Boolean);
  if (follow && box) stage.reveal(box);
  redraw();
});
document.fonts.ready.then(actions.showAll);
