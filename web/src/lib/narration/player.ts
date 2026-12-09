import type { PhononTTS, LoadProgress } from "phonon-tts";
import { narrationPassages } from "./text";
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
let progress: ((p: LoadProgress) => void) | undefined;

function engine() {
  if (!loaded) {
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
        onProgress: (update) => progress?.(update),
      });
    })();
    const attempt = loaded;
    void attempt.catch(() => {
      if (loaded === attempt) loaded = undefined;
    });
  }
  return loaded;
}

export type PlayerState = "loading" | "playing" | "paused";

export function narrate(
  getText: () => string | Promise<string>,
  voice: NarrationVoice,
  update: (state: PlayerState, detail?: string) => void,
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
  progress = (p) => {
    if (p.file === "weights" && !p.cached)
      update(
        "loading",
        `Loading voice model · ${Math.round(p.loaded / 1048576)} MiB`,
      );
  };
  const done = (async () => {
    try {
      await resumed;
      const text = (await getText()).trim();
      if (!text) throw new Error("There is no text to read on this page.");
      signal.throwIfAborted();
      const tts = await engine();
      signal.throwIfAborted();
      let end = context.currentTime;
      let started = false;
      const wait = () => new Promise((resolve) => setTimeout(resolve, 60));
      for (const passage of narrationPassages(text)) {
        signal.throwIfAborted();
        for await (const pcm of tts.stream(passage, {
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
          end += buffer.duration;
          if (!started) {
            started = true;
            progress = undefined;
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
        progress = undefined;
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
