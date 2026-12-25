import { Presence } from "phoenix";
import { channel } from "./document_socket";
import { clientId } from "./identity";
import { cssColor } from "./colors";

const presence = new Presence(channel);

const initials = (name) => {
  const words = name.split(/\s+/).filter(Boolean);
  return [words[0], words.slice(1).at(-1)].map((word) => [...(word ?? "")][0]).join("").toUpperCase();
};

const renderPerson = ({ id, name, color }, onClick) => {
  const label = document.createElement("span");
  label.className = "sr-only";
  label.textContent = id === clientId ? `${name} (you)` : name;

  const item = document.createElement("li");
  item.className = `avatar ${id === clientId ? "max-md:hidden" : ""}`;
  item.style.backgroundColor = color;
  item.dataset.initials = initials(name);
  item.title = label.textContent;
  item.append(label);
  if (onClick && id !== clientId) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "absolute inset-0 cursor-pointer rounded-full";
    button.title = `Go to ${name}`;
    button.setAttribute("aria-label", button.title);
    button.addEventListener("click", () => onClick(id));
    item.classList.add("relative");
    item.append(button);
  }
  return item;
};

// Calls `onPeople` with the others whenever that changes, and `onLeave` with who left.
// `onClick` makes their pictures buttons.
export const startPeople = ({ onPeople, onLeave, onClick }) => {
  presence.onSync(() => {
    const people = presence.list((id, { metas: [{ name, color }] }) => ({ id, name, color: cssColor(color) }));
    document.getElementById("people").replaceChildren(...people.map((person) => renderPerson(person, onClick)));
    onPeople(people.filter(({ id }) => id !== clientId));
  });
  presence.onLeave((id, { metas }) => metas.length === 0 && onLeave(id));
};

export const onArrival = (callback) =>
  presence.onJoin((id, current) => {
    if (!current && id !== clientId) callback();
  });
