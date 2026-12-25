"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

const key = "pear:display-mode";
type Mode = "standard" | "touch";
type DisplayPreference = {
  mode: Mode;
  setMode: (mode: Mode) => void;
  temporary: boolean;
};
const DisplayContext = createContext<DisplayPreference | null>(null);

export function useDisplayMode() {
  const settings = useContext(DisplayContext);
  if (!settings) throw new Error("DisplayModeProvider is missing");
  return settings;
}

export function DisplayModeProvider({ children }: { children: ReactNode }) {
  const [mode, select] = useState<Mode>("standard");
  const [temporary, setTemporary] = useState(false);

  useEffect(() => {
    function restore() {
      try {
        select(localStorage.getItem(key) === "touch" ? "touch" : "standard");
        setTemporary(false);
      } catch {
        setTemporary(true);
      }
    }
    restore();
    function onStorage(event: StorageEvent) {
      if (event.key === key || event.key === null) restore();
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  function setMode(next: Mode) {
    select(next);
    try {
      localStorage.setItem(key, next);
      setTemporary(false);
    } catch {
      setTemporary(true);
    }
  }

  return (
    <DisplayContext.Provider value={{ mode, setMode, temporary }}>
      {children}
    </DisplayContext.Provider>
  );
}

export function DisplayModeSettings() {
  const { mode, setMode, temporary } = useDisplayMode();
  return (
    <fieldset className="mt-6">
      <legend className="font-medium">Display mode</legend>
      <p
        className="mt-1 text-sm text-neutral-500 dark:text-neutral-400"
        role="status"
      >
        {temporary
          ? "Storage is unavailable. This choice lasts for this session."
          : "Applies to all workspaces in this app or browser on this device."}
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {(["standard", "touch"] as const).map((option) => (
          <label
            key={option}
            className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 ${
              mode === option
                ? "border-blue-600 bg-blue-50 dark:border-blue-400 dark:bg-blue-950/40"
                : "border-neutral-200 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
            }`}
          >
            <input
              type="radio"
              name="display-mode"
              value={option}
              checked={mode === option}
              onChange={() => setMode(option)}
              className="mt-0.5 size-5 shrink-0 accent-blue-600"
            />
            <span>
              <span className="block font-medium">
                {option === "touch" ? "Touch" : "Standard"}
              </span>
              <span className="mt-1 block text-sm text-neutral-600 dark:text-neutral-300">
                {option === "touch"
                  ? "Larger navigation and calendar controls. Tap an event to change its time."
                  : "Compact controls with drag and drop for a mouse or trackpad."}
              </span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function DisplaySwitch({
  label,
  checked,
  onToggle,
}: {
  label: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className="flex min-h-12 w-full items-center justify-between gap-2 px-3 text-sm hover:bg-neutral-50 dark:hover:bg-neutral-700"
    >
      {label}
      <span
        aria-hidden
        className={`flex h-6 w-11 items-center rounded-full p-1 ${checked ? "justify-end bg-blue-600" : "bg-neutral-400 dark:bg-neutral-600"}`}
      >
        <span className="size-4 rounded-full bg-white shadow" />
      </span>
    </button>
  );
}

// Available without navigating away from an open calendar or document.
export function TouchModeSwitch() {
  const { mode, setMode, temporary } = useDisplayMode();
  const touch = mode === "touch";
  return (
    <>
      <DisplaySwitch
        label="Touch mode"
        checked={touch}
        onToggle={() => setMode(touch ? "standard" : "touch")}
      />
      {temporary && (
        <p role="status" className="px-3 text-sm">
          Only for this session
        </p>
      )}
    </>
  );
}
