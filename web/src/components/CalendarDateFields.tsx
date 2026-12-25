"use client";

import { useRef } from "react";
import {
  inputValue,
  shiftEventFields,
  type TimeStep,
} from "../lib/calendar/eventTimes";
import { useDisplayMode } from "./DisplayMode";

type Props = {
  start: number;
  last?: number;
  allDay: boolean;
  setError: (message: string) => void;
};

// Native date inputs stay editable, including in Standard mode. Quick moves
// update only the draft. The enclosing form owns the explicit save action.
export function CalendarDateFields({ start, last, allDay, setError }: Props) {
  const { mode } = useDisplayMode();
  const startRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLInputElement>(null);
  const type = allDay ? "date" : "datetime-local";

  function move(unit: TimeStep, direction: -1 | 1) {
    const first = startRef.current!;
    const end = endRef.current;
    const next = shiftEventFields(
      first.value,
      end?.value ?? first.value,
      allDay,
      unit,
      direction,
    );
    if ("error" in next) {
      setError(next.error);
      return;
    }
    setError("");
    first.value = next.start;
    if (end) end.value = next.last;
  }

  return (
    <>
      <label className="grid min-w-0 gap-1">
        {last === undefined ? "Date" : "Start"}
        <input
          ref={startRef}
          required
          name="start"
          type={type}
          className="min-w-0"
          defaultValue={inputValue(start, allDay)}
        />
      </label>
      {last !== undefined && (
        <label className="grid min-w-0 gap-1">
          End
          <input
            ref={endRef}
            required
            name="end"
            type={type}
            className="min-w-0"
            defaultValue={inputValue(last, allDay)}
          />
        </label>
      )}
      {mode === "touch" && (
        <div
          className="grid w-full grid-cols-2 gap-2"
          role="group"
          aria-label="Move the entire event"
        >
          <button type="button" onClick={() => move("day", -1)}>
            −1 day
          </button>
          <button type="button" onClick={() => move("day", 1)}>
            +1 day
          </button>
          {!allDay && (
            <>
              <button type="button" onClick={() => move("quarter", -1)}>
                −15 min
              </button>
              <button type="button" onClick={() => move("quarter", 1)}>
                +15 min
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}
