import { channel, join } from "./document_socket";
import { quill } from "./editor";

const formatting = document.getElementById("formatting");
const title = document.getElementById("title");
const viewOnly = document.getElementById("view-only");
const saveError = document.getElementById("save-error");
const noAccess = document.getElementById("no-access");

let role = window.props.role;

const update = () => {
  const canEdit = ["owner", "editor"].includes(role);
  quill.enable(canEdit && saveError.hidden);
  formatting.hidden = !canEdit;
  title.readOnly = !canEdit;
  viewOnly.hidden = canEdit;
  noAccess.hidden = Boolean(role);
};

const setRole = (newRole) => {
  role = newRole;
  update();
  if (role) return;
  // Don't leave behind what this person may no longer see.
  channel.leave();
  quill.setContents([], "api");
};

// After an edit was refused, what's here differs from the saved document.
export const pauseEditing = () => {
  saveError.hidden = false;
  update();
};

channel.on("access", ({ role }) => setRole(role));
join
  .receive("ok", ({ role }) => setRole(role))
  .receive("error", ({ reason }) => reason === "no_access" && setRole(null));
update();
