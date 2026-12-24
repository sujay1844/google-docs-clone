import { channel, join } from "./document_socket";
import { quill } from "./editor";
import { setCommentRole } from "./comments";
import { stopSaving } from "./storage";

const formatting = document.getElementById("formatting");
const title = document.getElementById("title");
const openHistory = document.getElementById("open-history");
const viewOnly = document.getElementById("view-only");
const status = document.getElementById("status");
const saveError = document.getElementById("save-error");
const noAccess = document.getElementById("no-access");

let role = window.props.role;
let isReady = false; // Whether the document has been loaded

const update = () => {
  const canEdit = ["owner", "editor"].includes(role);
  quill.enable(isReady && canEdit && saveError.hidden);
  formatting.hidden = !canEdit;
  openHistory.hidden = !canEdit;
  title.readOnly = !canEdit;
  viewOnly.hidden = canEdit;
  viewOnly.textContent = role === "commenter" ? "Can comment" : "View only";
  setCommentRole(role);
  noAccess.hidden = Boolean(role);
};

const setRole = (newRole) => {
  role = newRole;
  update();
  if (role) return;
  // Someone who was logged out can still send their last edits after logging in.
  stopSaving({ forget: status.dataset.saved === "true" });
  // Don't leave behind what this person may no longer see.
  channel.leave();
  quill.setContents([], "api");
};

// After an edit was refused, what's here differs from the saved document.
export const pauseEditing = () => {
  saveError.hidden = false;
  stopSaving({ forget: true });
  update();
};

channel.on("access", ({ role }) => setRole(role));
join
  .receive("ok", ({ role }) => setRole(role))
  .receive("error", ({ reason }) => reason === "no_access" && setRole(null));
update();

export const allowEditing = () => {
  isReady = true;
  update();
};
