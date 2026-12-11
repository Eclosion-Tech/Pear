import { afterEach, expect, it, vi } from "vitest";
import {
  downloadPercent,
  setDownloadPercent,
  subscribeToDownload,
  updateDownloadProgress,
} from "./download";

afterEach(() => setDownloadPercent(null));

it("reports model bytes even when the CDN omits Content-Length", () => {
  updateDownloadProgress({ file: "weights", loaded: 108_724_174, total: null, cached: false });
  expect(downloadPercent()).toBe(50);
});

it("keeps cached playback and smaller supporting files out of the model toast", () => {
  updateDownloadProgress({ file: "weights", loaded: 100, total: 100, cached: true });
  updateDownloadProgress({ file: "tokenizer", loaded: 2, total: 4, cached: false });
  expect(downloadPercent()).toBeNull();
});

it("notifies once per displayed percentage and again when the toast closes", () => {
  const notify = vi.fn();
  const unsubscribe = subscribeToDownload(notify);
  try {
    for (const loaded of [101, 109, 1000]) {
      updateDownloadProgress({ file: "weights", loaded, total: 1000, cached: false });
    }
    expect(downloadPercent()).toBe(100);
    setDownloadPercent(null);
    expect(notify).toHaveBeenCalledTimes(3);
  } finally {
    unsubscribe();
  }
});
