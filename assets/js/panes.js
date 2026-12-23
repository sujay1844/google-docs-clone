// Phones show one pane at a time. Switching shows the same part of the document in the other.
let progress = 0;

const scrollable = () => document.documentElement.scrollHeight - window.innerHeight;

window.addEventListener("scroll", () => {
  if (scrollable() > 0) progress = window.scrollY / scrollable();
});

document.getElementById("panes").addEventListener("change", () => {
  window.scrollTo(0, progress * scrollable());
});
