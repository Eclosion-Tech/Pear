export interface ReadingCue {
  blockId: number;
  paragraph: number;
}

export interface ReadingPassage {
  text: string;
  cue?: ReadingCue;
}

export type ReadingText = string | ReadingPassage[];

// null marks the end of the broadcast copy. An empty string skips a cue.
function spokenLine(line: string, morningDownload: boolean): string | null {
  const clean = line
    .replace(/^\s{0,3}#{1,6}\s+/, "")
    .replace(/\*\*/g, "")
    .trim();
  if (morningDownload && /^sources\s*:?$/i.test(clean)) return null;
  if (
    morningDownload &&
    /^\[(?:music|sfx|pause|beat|cue|intro|outro)\b[^\]]*\]$/i.test(clean)
  )
    return "";
  const text = clean.replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, "$1");
  return morningDownload
    ? text.replace(/\s*\[\d+(?:\s*[,–-]\s*\d+)*\]/g, "")
    : text;
}

export function spokenText(markdown: string, morningDownload = false): string {
  const lines: string[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const text = spokenLine(line, morningDownload);
    if (text === null) break;
    if (text || !line.trim()) lines.push(text);
  }
  return lines.join("\n").trim();
}

// A page paragraph is a synthesis boundary, so its highlight can be timed to PCM.
export function pagePassages(
  blocks: { id: number; markdown: string }[],
  morningDownload: boolean,
): ReadingPassage[] {
  const result: ReadingPassage[] = [];
  for (const block of blocks) {
    let paragraph = 0;
    for (const line of block.markdown.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const text = spokenLine(line, morningDownload);
      if (text === null) return result;
      const cue = { blockId: block.id, paragraph: paragraph++ };
      if (text)
        for (const part of narrationPassages(text))
          result.push({ text: part, cue });
    }
  }
  return result;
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
