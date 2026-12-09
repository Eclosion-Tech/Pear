"use client";

import { useEffect, useRef, useState } from "react";
import { narrate, type PlayerState } from "@/src/lib/narration/player";
import {
  defaultVoice,
  isNarrationVoice,
  narrationVoices,
  voiceName,
  type NarrationVoice,
} from "@/src/lib/narration/voices";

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
}: {
  getText: () => string | Promise<string>;
  preferredVoice?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [voice, setVoice] = useState<NarrationVoice>(defaultVoice);
  const [state, setState] = useState<PlayerState | "idle">("idle");
  const [message, setMessage] = useState("");
  const session = useRef<ReturnType<typeof narrate> | null>(null);
  useEffect(
    () => () => {
      const current = session.current;
      session.current = null;
      current?.stop();
    },
    [],
  );
  useEffect(() => {
    session.current?.stop();
    setVoice(
      isNarrationVoice(preferredVoice) ? preferredVoice : listenerVoice(),
    );
  }, [preferredVoice, open]);

  async function play() {
    setMessage("");
    try {
      if (state === "playing") return await session.current?.pause();
      if (state === "paused") return await session.current?.resume();
      const current = narrate(getText, voice, (next, detail) => {
        setState(next);
        setMessage(detail ?? "");
      });
      session.current = current;
      current.signal.addEventListener(
        "abort",
        () => {
          if (session.current !== current) return;
          session.current = null;
          setState("idle");
          setMessage("");
        },
        { once: true },
      );
      try {
        await current.done;
      } catch (err) {
        if (!current.signal.aborted && session.current === current) throw err;
      } finally {
        if (session.current === current) {
          session.current = null;
          setState("idle");
        }
      }
    } catch (err) {
      setMessage(
        err instanceof Error ? err.message : "Playback failed. Try again.",
      );
      setState("idle");
    }
  }
  const button =
    "rounded px-2 py-1 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800";
  return (
    <div className="flex flex-wrap items-center gap-1 text-neutral-600 dark:text-neutral-300">
      <button
        type="button"
        className={button}
        aria-expanded={open}
        onClick={() => {
          session.current?.stop();
          setMessage("");
          setOpen(!open);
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
            disabled={state === "loading"}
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
                setMessage("");
              }}
            >
              Stop
            </button>
          )}
          <span role="status" className="text-xs">
            {message ||
              (state === "idle"
                ? "First play downloads the on-device model (207 MiB) and voice."
                : "")}
          </span>
          <a
            className="text-xs underline"
            href="/narration/credits.txt"
            target="_blank"
            rel="noreferrer"
          >
            Voice credits
          </a>
        </>
      )}
    </div>
  );
}
