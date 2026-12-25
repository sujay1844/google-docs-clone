import { quill } from "./editor";

const UPDATE_DELAY_MS = 200;

const outline = document.getElementById("outline");
const wordCounts = document.querySelectorAll("[data-word-count]");
const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
let timer = null;

const renderHeading = (line) => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "block w-full truncate rounded px-2 py-1 text-left hover:bg-slate-200";
  button.style.paddingLeft = `${line.formats().header * 0.75 - 0.25}rem`;
  button.textContent = line.domNode.textContent;
  button.addEventListener("click", () => {
    line.domNode.scrollIntoView({ behavior: "smooth", block: "center" });
    quill.setSelection(quill.getIndex(line), 0, "user");
  });
  const item = document.createElement("li");
  item.append(button);
  return item;
};

const update = () => {
  timer = null;
  const headings = quill.getLines().filter((line) => line.formats().header && line.domNode.textContent.trim());
  outline.querySelector("ul").replaceChildren(...headings.map(renderHeading));
  outline.querySelector("p").hidden = headings.length > 0;

  const words = [...segmenter.segment(quill.getText())].filter((part) => part.isWordLike).length;
  const count = `${words.toLocaleString()} ${words === 1 ? "word" : "words"}`;
  wordCounts.forEach((element) => (element.textContent = count));
};

quill.on("text-change", () => (timer ??= setTimeout(update, UPDATE_DELAY_MS)));
update();
