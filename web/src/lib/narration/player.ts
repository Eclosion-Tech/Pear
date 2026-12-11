import type { PhononTTS } from "phonon-tts";
import { setDownloadPercent, updateDownloadProgress } from "./download";
import {
  narrationPassages,
  type ReadingCue,
  type ReadingText,
  type ReadingPassage,
} from "./text";
import { narrationVoices, type NarrationVoice } from "./voices";

const repo =
  "https://huggingface.co/kyutai/pocket-tts-without-voice-cloning/resolve";
const language = "languages/english_drifting_26-09";
const runtimeUrl = "/narration/0.8.2/index.js";
const model = {
  config: "/narration/english-drifting.json",
  weights: {
    q8: `${repo}/a5ce31f3eba7a3b0cb9c24ba2015b098f278eaae/${language}/model.safetensors`,
  },
  tokenizer: `${repo}/00eac05ed3d16bdc3f6b5d598874019c34a89214/languages/english_2026-09/tokenizer.json`,
  voices: Object.fromEntries(
    narrationVoices.map((voice) => [
      voice,
      `${repo}/1e08e6a23401048648a9fdcfde2f89348215c2a7/${language}/embeddings/${voice}.safetensors`,
    ]),
  ),
  defaultVoice: "george",
};

let loaded: Promise<PhononTTS> | undefined;
let active: AbortController | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
export class ModelDownloadRequired extends Error {}

// Match the checkpoint entry used by the pinned phonon-tts runtime. Only inspect
// the response headers here. Reading its body would allocate another 207 MiB.
async function modelCached() {
  try {
    return !!(await caches.match(model.weights.q8, {
      cacheName: "phonon-tts-v1",
    }));
  } catch {
    return false;
  }
}

function engine(startingDownload: boolean) {
  if (!loaded) {
    if (startingDownload) setDownloadPercent(0);
    loaded = (async () => {
      const runtime: typeof import("phonon-tts") = await import(
        /* webpackIgnore: true */ /* turbopackIgnore: true */ runtimeUrl
      );
      return runtime.PhononTTS.load({
        model,
        lang: "en",
        quant: "q8",
        device: "cpu",
        threads: 1,
        onProgress: updateDownloadProgress,
      });
    })().finally(() => setDownloadPercent(null));
    const attempt = loaded;
    void attempt.catch(() => {
      if (loaded === attempt) loaded = undefined;
    });
  }
  return loaded;
}

export type PlayerState = "loading" | "playing" | "paused";

export function narrate(
  getText: () => ReadingText | Promise<ReadingText>,
  voice: NarrationVoice,
  update: (state: PlayerState, detail?: string) => void,
  allowDownload = false,
  onCue?: (cue: ReadingCue) => void,
) {
  active?.abort();
  clearTimeout(idle);
  const controller = new AbortController();
  active = controller;
  const { signal } = controller;
  const context = new AudioContext();
  const resumed = context.resume();
  const close = () => {
    if (context.state !== "closed") void context.close().catch(() => {});
  };
  signal.addEventListener("abort", close, { once: true });
  update("loading", "Preparing voice…");
  const done = (async () => {
    try {
      await resumed;
      const input = await getText();
      const passages: ReadingPassage[] =
        typeof input === "string"
          ? Array.from(narrationPassages(input), (text) => ({ text }))
          : input;
      if (!passages.length)
        throw new Error("There is no text to read on this page.");
      signal.throwIfAborted();
      const needsDownload = !loaded && !(await modelCached());
      signal.throwIfAborted();
      if (!loaded && needsDownload && !allowDownload)
        throw new ModelDownloadRequired();
      const tts = await engine(needsDownload);
      signal.throwIfAborted();
      let end = context.currentTime;
      let started = false;
      const wait = () => new Promise((resolve) => setTimeout(resolve, 60));
      // A one-frame silent marker fires on the playback clock, including after a
      // pause. Synthesis can already be working on the next paragraph by then.
      const markerBuffer = onCue
        ? context.createBuffer(1, 1, context.sampleRate)
        : undefined;
      let lastCue: ReadingCue | undefined;
      for (const passage of passages) {
        signal.throwIfAborted();
        for await (const pcm of tts.stream(passage.text, {
          voice,
          temperature: 0.3,
          signal,
        })) {
          signal.throwIfAborted();
          while (
            context.state === "suspended" ||
            end > context.currentTime + 1.5
          ) {
            signal.throwIfAborted();
            await wait();
          }
          const buffer = context.createBuffer(1, pcm.length, tts.sampleRate);
          buffer.getChannelData(0).set(pcm);
          const source = context.createBufferSource();
          source.buffer = buffer;
          source.connect(context.destination);
          end = Math.max(context.currentTime + (started ? 0 : 0.15), end);
          source.start(end);
          const cue = passage.cue;
          if (cue && cue !== lastCue && markerBuffer && onCue) {
            lastCue = cue;
            const marker = context.createBufferSource();
            marker.buffer = markerBuffer;
            marker.connect(context.destination);
            marker.onended = () => {
              marker.disconnect();
              if (!signal.aborted && active === controller) onCue(cue);
            };
            marker.start(end);
          }
          end += buffer.duration;
          if (!started) {
            started = true;
            update("playing");
          }
        }
      }
      if (!started) throw new Error("The voice returned no audio.");
      while (context.currentTime < end) {
        signal.throwIfAborted();
        await wait();
      }
    } finally {
      signal.removeEventListener("abort", close);
      close();
      if (active === controller) {
        active = undefined;
        idle = setTimeout(() => {
          const previous = loaded;
          loaded = undefined;
          void previous?.then(
            (tts) => tts.dispose(),
            () => {},
          );
        }, 30_000);
      }
    }
  })();
  return {
    done,
    stop: () => controller.abort(),
    signal,
    pause: async () => {
      await context.suspend();
      if (!signal.aborted) update("paused");
    },
    resume: async () => {
      await context.resume();
      if (!signal.aborted) update("playing");
    },
  };
}
