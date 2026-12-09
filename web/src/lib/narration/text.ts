/** Keep the spoken copy independent from what is saved in the editor. */
export function spokenText(markdown: string, morningDownload = false): string {
  const lines: string[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const clean = line
      .replace(/^\s{0,3}#{1,6}\s+/, "")
      .replace(/\*\*/g, "")
      .trim();
    if (morningDownload && /^sources\s*:?$/i.test(clean)) break;
    if (
      morningDownload &&
      /^\[(?:music|sfx|pause|beat|cue|intro|outro)\b[^\]]*\]$/i.test(clean)
    )
      continue;
    const text = clean.replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, "$1");
    lines.push(
      morningDownload
        ? text.replace(/\s*\[\d+(?:\s*[,–-]\s*\d+)*\]/g, "")
        : text,
    );
  }
  return lines.join("\n").trim();
}

// Bound speculative synthesis during pauses while keeping complete sentences
// together whenever possible. The runtime itself handles tokenization.
export function* narrationPassages(text: string): Generator<string> {
  const segments = new Intl.Segmenter("en", { granularity: "sentence" });
  let pending = "";
  for (const { segment } of segments.segment(text)) {
    for (const word of segment.match(/\S+/g) ?? []) {
      if (pending.length + word.length > 1200) {
        if (pending) yield pending;
        pending = "";
      }
      pending += (pending ? " " : "") + word;
    }
    if (pending.length >= 500) {
      yield pending;
      pending = "";
    }
  }
  if (pending) yield pending;
}
