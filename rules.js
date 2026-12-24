import MarkdownIt from "markdown-it";
import defaultRules from "./bootstrap.example/rules.md?raw";
import "./rules.css";

export function showRules(markdown = defaultRules, key) {
  if (!markdown.trim()) return;
  const dialog = document.createElement("dialog");
  dialog.className = "rules";
  dialog.lang = "ru";
  dialog.setAttribute("aria-label", "Правила использования");
  const content = document.createElement("article");
  content.tabIndex = 0;
  // Render text locally. No embedded HTML or remote image requests.
  const md = new MarkdownIt({ html: false });
  md.renderer.rules.image = (tokens, index) =>
    md.utils.escapeHtml(tokens[index].content);
  md.validateLink = (url) => /^https?:\/\//i.test(url);
  content.innerHTML = md.render(markdown);
  for (const link of content.querySelectorAll("a")) {
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  }
  const footer = document.createElement("footer");
  const button = document.createElement("button");
  button.type = "button";
  button.autofocus = true;
  button.textContent = "Понятно";
  button.addEventListener("click", () => dialog.close());
  footer.append(button);
  dialog.append(content, footer);
  dialog.addEventListener(
    "close",
    () => {
      dialog.remove();
      localStorage.setItem(key, "1");
    },
    { once: true },
  );
  document.body.append(dialog);
  dialog.showModal();
}
