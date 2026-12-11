"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ModelDownloadRequired,
  narrate,
  type PlayerState,
} from "@/src/lib/narration/player";
import {
  defaultVoice,
  isNarrationVoice,
  narrationVoices,
  voiceName,
  type NarrationVoice,
} from "@/src/lib/narration/voices";

import type {
  ReadingCue,
  ReadingPassage,
  ReadingText,
} from "@/src/lib/narration/text";

const preference = "pear.readAloud.voice";
function listenerVoice(): NarrationVoice {
  try {
    const stored = localStorage.getItem(preference);
    if (isNarrationVoice(stored)) return stored;
  } catch {
    /* Storage is optional. */
  }
  return defaultVoice;
}

export function ReadAloud({
  getText,
  preferredVoice,
  onCue,
  pageReader,
}: {
  getText: () => ReadingText | Promise<ReadingText>;
  onCue?: (cue: ReadingCue | null) => void;
  preferredVoice?: string | null;
  pageReader?: {
    passages?: ReadingPassage[];
    error: string;
    onClose: () => void;
  };
}) {
  const [chatOpen, setOpen] = useState(false);
  const open = !!pageReader || chatOpen;
  const passages = pageReader?.passages;
  // Each spoken paragraph is one stop, including paragraphs split for synthesis.
  const stops = useMemo(
    () =>
      (passages ?? []).flatMap(({ cue }, offset) =>
        cue && cue !== passages?.[offset - 1]?.cue ? [{ cue, offset }] : [],
      ),
    [passages],
  );
  const [position, setPosition] = useState(0);
  const [finished, setFinished] = useState(false);
  const [preview, setPreview] = useState<number | null>(null);
  const dragging = useRef(false);
  const displayed = preview ?? position;
  const [voice, setVoice] = useState<NarrationVoice>(defaultVoice);
  const [state, setState] = useState<PlayerState | "idle">("idle");
  const [message, setMessage] = useState("");
  const prompt = useRef<HTMLDialogElement>(null);
  const promptTitle = useId();
  const session = useRef<ReturnType<typeof narrate> | null>(null);
  useEffect(
    () => () => {
      const current = session.current;
      session.current = null;
      current?.stop();
      onCue?.(null);
    },
    [onCue],
  );
  useEffect(() => {
    session.current?.stop();
    setVoice(
      isNarrationVoice(preferredVoice) ? preferredVoice : listenerVoice(),
    );
  }, [preferredVoice, open]);

  async function play(
    allowDownload = false,
    start = finished ? 0 : position,
    seek = false,
  ) {
    setMessage("");
    try {
      if (!seek && state === "playing") return await session.current?.pause();
      if (!seek && state === "paused" && session.current)
        return await session.current?.resume();
      setFinished(false);
      setPosition(start);
      const current = narrate(
        passages ? () => passages.slice(stops[start]?.offset ?? 0) : getText,
        voice,
        (next, detail) => {
          setState(next);
          setMessage(detail ?? "");
        },
        allowDownload,
        onCue &&
          ((cue) => {
            const index = stops.findIndex((stop) => stop.cue === cue);
            if (index >= 0) setPosition(index);
            onCue(cue);
          }),
      );
      session.current = current;
      current.signal.addEventListener(
        "abort",
        () => {
          if (session.current !== current) return;
          onCue?.(null);
          session.current = null;
          setState("idle");
          setMessage("");
        },
        { once: true },
      );
      try {
        await current.done;
        if (!current.signal.aborted && session.current === current)
          setFinished(true);
      } catch (err) {
        if (!current.signal.aborted && session.current === current) throw err;
      } finally {
        if (session.current === current) {
          onCue?.(null);
          session.current = null;
          setState("idle");
        }
      }
    } catch (err) {
      if (err instanceof ModelDownloadRequired) {
        setMessage("");
        prompt.current?.showModal();
        return;
      }
      setMessage(
        err instanceof Error ? err.message : "Playback failed. Try again.",
      );
      setState("idle");
    }
  }
  function seekTo(index: number) {
    const stop = stops[index];
    if (!stop) return;
    session.current?.stop();
    setPosition(index);
    setFinished(false);
    onCue?.(stop.cue);
    if (state === "playing" || state === "loading") {
      void play(false, index, true);
    } else if (state === "paused") {
      setState("paused");
    }
  }
  const button =
    "rounded px-2 py-1 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800";
  return (
    <div
      aria-label={open ? "Read-aloud controls" : undefined}
      role={open ? "group" : undefined}
      className={`flex flex-wrap items-center gap-1 text-neutral-600 dark:text-neutral-300 ${onCue && open ? "sticky top-0 z-20 mb-2 rounded-lg border border-neutral-200 bg-white px-2 py-1.5 shadow-sm dark:border-neutral-700 dark:bg-neutral-900" : ""}`}
    >
      <button
        type="button"
        className={button}
        aria-expanded={open}
        onClick={() => {
          session.current?.stop();
          setMessage("");
          if (pageReader) pageReader.onClose();
          else setOpen(!open);
        }}
      >
        {open ? "Close reader" : "Listen"}
      </button>
      {open && (
        <>
          <select
            aria-label="Reading voice"
            className="rounded border bg-transparent px-1 text-xs"
            value={voice}
            onChange={(e) => {
              if (!isNarrationVoice(e.target.value)) return;
              session.current?.stop();
              setMessage("");
              setVoice(e.target.value);
              if (!preferredVoice)
                try {
                  localStorage.setItem(preference, e.target.value);
                } catch {
                  /* optional */
                }
            }}
          >
            {narrationVoices.map((v) => (
              <option key={v} value={v}>
                {voiceName(v)}
              </option>
            ))}
          </select>
          <button
            className={button}
            type="button"
            disabled={state === "loading" || (!!pageReader && !stops.length)}
            onClick={() => void play()}
          >
            {state === "playing"
              ? "Pause"
              : state === "paused"
                ? "Resume"
                : "Play"}
          </button>
          {state !== "idle" && (
            <button
              className={button}
              type="button"
              onClick={() => {
                session.current?.stop();
                setPosition(0);
                setFinished(false);
                setState("idle");
                onCue?.(null);
                setMessage("");
              }}
            >
              Stop
            </button>
          )}
          <span role="status" className="text-xs">
            {pageReader?.error ||
              (pageReader && !passages
                ? "Loading page…"
                : pageReader && !stops.length
                  ? "There is no text to read on this page."
                  : message)}
          </span>
          <dialog
            ref={prompt}
            aria-labelledby={promptTitle}
            className="fixed inset-0 m-auto w-[min(24rem,calc(100%_-_2rem))] rounded-xl border border-neutral-200 bg-white p-5 text-neutral-900 shadow-xl backdrop:bg-black/40 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
          >
            <h2 id={promptTitle} className="text-base font-semibold">
              Download the read-aloud model?
            </h2>
            <p className="mt-2 text-sm">
              The model is about 207 MiB, plus a small file for your voice. Pear
              saves it in this browser for future playback. Your text stays on
              this device.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                className={button}
                onClick={() => prompt.current?.close()}
              >
                Not now
              </button>
              <button
                type="button"
                className="rounded bg-neutral-900 px-3 py-1.5 text-sm text-white dark:bg-white dark:text-neutral-900"
                onClick={() => {
                  prompt.current?.close();
                  void play(true);
                }}
              >
                Download and play
              </button>
            </div>
          </dialog>
          <a
            className="text-xs underline"
            href="/narration/credits.txt"
            target="_blank"
            rel="noreferrer"
          >
            Voice credits
          </a>
          {pageReader && (
            <div className="flex w-full min-w-0 items-center gap-3 px-1">
              <input
                type="range"
                aria-label="Reading position"
                aria-valuetext={
                  stops.length
                    ? `Passage ${displayed + 1} of ${stops.length}`
                    : "No passages available"
                }
                className="h-6 min-w-0 flex-1 cursor-pointer accent-blue-600 disabled:cursor-default"
                min={0}
                max={Math.max(1, stops.length - 1)}
                step={1}
                value={displayed}
                disabled={stops.length < 2}
                onPointerDown={(event) => {
                  dragging.current = true;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  setPreview(position);
                }}
                onChange={(event) => {
                  const next = event.currentTarget.valueAsNumber;
                  if (dragging.current) setPreview(next);
                  else seekTo(next);
                }}
                onPointerUp={(event) => {
                  if (!dragging.current) return;
                  dragging.current = false;
                  setPreview(null);
                  seekTo(event.currentTarget.valueAsNumber);
                }}
                onLostPointerCapture={() => {
                  dragging.current = false;
                  setPreview(null);
                }}
              />
              {stops.length > 0 && (
                <span className="shrink-0 text-xs tabular-nums">
                  Passage {displayed + 1} of {stops.length}
                </span>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
