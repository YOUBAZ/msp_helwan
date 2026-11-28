"use client";

import { Lock } from "lucide-react";
import { byDay, type InterviewCommittee, slotDay, slotTime } from "@/lib/interviews";

type Props = {
  committees: InterviewCommittee[];
  free: Record<string, string[]>;
  /** committeeId → picked time (null = ticked, no time yet). Missing = not applying. */
  value: Record<string, string | null>;
  onToggle: (committeeId: string, on: boolean) => void;
  onPick: (committeeId: string, iso: string) => void;
  /** Committees whose interview can't be changed any more. */
  locked?: Set<string>;
  disabled?: boolean;
};

const TRACK = { technical: 0, non_technical: 1 } as const;

/** Tick committees, then pick one free time for each. Times already used by another pick are disabled. */
export default function InterviewPicker({ committees, free, value, onToggle, onPick, locked, disabled }: Props) {
  const sorted = [...committees].sort((a, b) => TRACK[a.track] - TRACK[b.track]);
  const picked = new Map(Object.entries(value).filter(([, v]) => v) as [string, string][]);
  return (
    <div className="space-y-4">
      <fieldset className="flex flex-wrap gap-2">
        <legend className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2">
          Committees you&apos;re applying to
        </legend>
        {sorted.map((c) => {
          const on = c.id in value;
          const isLocked = locked?.has(c.id);
          return (
            <label
              key={c.id}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl border text-sm font-bold cursor-pointer ${
                on ? "bg-blue-900 border-blue-900 text-white" : "bg-white border-slate-200 text-slate-700"
              } ${isLocked || disabled ? "opacity-70 cursor-not-allowed" : ""}`}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={on}
                disabled={isLocked || disabled}
                onChange={(e) => onToggle(c.id, e.target.checked)}
              />
              {c.name}
            </label>
          );
        })}
      </fieldset>

      {sorted
        .filter((c) => c.id in value)
        .map((c) => {
          const mine = value[c.id];
          const isLocked = locked?.has(c.id);
          // Keep the candidate's own time visible even if it's no longer "free" for others.
          const times = [...new Set([...(free[c.id] ?? []), ...(mine ? [mine] : [])])];
          return (
            <div key={c.id} className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className="font-black text-blue-900">{c.name}</h4>
                {mine ? (
                  <span className="text-xs font-black text-green-700">
                    {slotDay(mine)} · {slotTime(mine)}
                  </span>
                ) : (
                  <span className="text-xs font-bold text-orange-700">Pick a time</span>
                )}
              </div>
              {isLocked ? (
                <p className="flex items-center gap-2 text-xs text-slate-500">
                  <Lock size={12} /> Less than 24 hours away. Please contact the club to change it.
                </p>
              ) : times.length === 0 ? (
                <p className="text-sm text-slate-500">No free times left for this committee.</p>
              ) : (
                byDay(times).map(([day, list]) => (
                  <div key={day}>
                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1.5">
                      {slotDay(list[0])}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {list.map((iso) => {
                        const selected = mine === iso;
                        const clash = !selected && [...picked].some(([id, t]) => id !== c.id && t === iso);
                        return (
                          <button
                            key={iso}
                            type="button"
                            disabled={disabled || clash}
                            title={clash ? "You have another interview then" : undefined}
                            aria-pressed={selected}
                            onClick={() => onPick(c.id, iso)}
                            className={`px-3 py-1.5 rounded-lg text-sm font-bold border transition-colors ${
                              selected
                                ? "bg-orange-600 border-orange-600 text-white"
                                : clash
                                  ? "bg-slate-100 border-slate-100 text-slate-300 line-through cursor-not-allowed"
                                  : "bg-white border-slate-200 text-slate-700 hover:border-blue-900"
                            }`}
                          >
                            {slotTime(iso)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
          );
        })}
    </div>
  );
}
