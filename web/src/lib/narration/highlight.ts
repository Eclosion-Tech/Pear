import type { ReadingCue } from "./text";

// Editors switch between static HTML and ProseMirror as blocks enter the
// viewport. Rebind the range to the mounted paragraph without changing the
// editor selection, document content, or scroll position.
export function highlightParagraph(editor: HTMLElement, cue: ReadingCue) {
  const name = "pear-read-aloud";
  const selector = `[data-source-block="${cue.blockId}"]`;
  let fallback: Element | undefined;
  let highlight: Highlight | undefined;
  function clear() {
    if (highlight && CSS.highlights.get(name) === highlight)
      CSS.highlights.delete(name);
    fallback?.removeAttribute("data-pear-reading");
    fallback = undefined;
    highlight = undefined;
  }
  function paint() {
    clear();
    const block = editor.querySelector(selector);
    if (!block) return;
    const text =
      block.querySelector(`[data-text-block="${cue.blockId}"]`) ?? block;
    const paragraphs = Array.from(
      text.querySelectorAll("p,h1,h2,h3,h4,h5,h6"),
    ).filter(
      (el) =>
        el.closest("[data-source-block]") === block && el.textContent?.trim(),
    );
    const target =
      paragraphs[cue.paragraph] ??
      (paragraphs.length === 1 ? paragraphs[0] : undefined);
    if (
      target &&
      typeof Highlight !== "undefined" &&
      typeof CSS !== "undefined" &&
      CSS.highlights
    ) {
      const range = document.createRange();
      range.selectNodeContents(target);
      highlight = new Highlight(range);
      CSS.highlights.set(name, highlight);
    } else {
      fallback = text;
      fallback.setAttribute("data-pear-reading", "");
    }
  }
  paint();
  const observer = new MutationObserver(paint);
  observer.observe(editor, {
    subtree: true,
    childList: true,
    characterData: true,
  });
  return () => {
    observer.disconnect();
    clear();
  };
}
