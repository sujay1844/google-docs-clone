import { channel, join } from "./document_socket";
import { forgetPage } from "./offline";
import { forgetSent, stopSaving } from "./storage";

const title = document.getElementById("title");
const openHistory = document.getElementById("open-history");
const viewOnly = document.getElementById("view-only");
const status = document.getElementById("status");
const saveError = document.getElementById("save-error");
const noAccess = document.getElementById("no-access");

let role = window.props.role;
let isReady = false; // Whether the document has been loaded
let onChange = () => {};

export const canOpen = () => Boolean(role);
export const canEdit = () => ["owner", "editor"].includes(role);

const update = () => {
  openHistory.hidden = !canEdit();
  title.readOnly = !canEdit();
  viewOnly.hidden = canEdit();
  viewOnly.textContent = role === "commenter" ? "Can comment" : "View only";
  noAccess.hidden = Boolean(role);
  onChange({ role, canEdit: canEdit(), isEnabled: isReady && canEdit() && saveError.hidden });
};

export const watchAccess = (listener) => {
  onChange = listener;
  update();
};

const setRole = (newRole) => {
  role = newRole;
  update();
  if (role) return;
  // Someone who was logged out can still send their last edits after logging in.
  stopSaving({ forget: status.dataset.saved === "true" });
  // Don't leave behind what this person may no longer see.
  forgetSent(window.props.document_id);
  forgetPage();
  channel.leave();
};

// After an edit was refused, what's here differs from the saved document.
export const pauseEditing = ({ forget }) => {
  saveError.hidden = false;
  stopSaving({ forget });
  update();
};

channel.on("access", ({ role }) => setRole(role));
join
  .receive("ok", ({ role }) => setRole(role))
  .receive("error", ({ reason }) => reason === "no_access" && setRole(null));

export const allowEditing = () => {
  isReady = true;
  update();
};
