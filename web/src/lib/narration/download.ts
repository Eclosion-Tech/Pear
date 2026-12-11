import type { LoadProgress } from "phonon-tts";

// Byte length of Pear's pinned English drifting checkpoint, for CDN responses
// that omit Content-Length.
const modelBytes = 217_448_348;
let percent: number | null = null;
const listeners = new Set<() => void>();

export const downloadPercent = () => percent;
export const subscribeToDownload = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function setDownloadPercent(next: number | null) {
  if (next === percent) return;
  percent = next;
  for (const notify of listeners) notify();
}

export function updateDownloadProgress(p: LoadProgress) {
  if (p.file !== "weights" || p.cached) return;
  setDownloadPercent(
    Math.min(100, Math.floor((100 * p.loaded) / (p.total || modelBytes))),
  );
}
