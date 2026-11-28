"use client";

import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button, Card, Checkbox, ErrorText, inputCls, labelCls } from "@/components/dashboard/ui";
import { useAuth } from "@/lib/auth";
import type { ScheduleAdmin } from "@/lib/interviews";

type Draft = {
  seasonId: string;
  days: string[];
  dayStart: string;
  dayEnd: string;
  slotMinutes: number;
  panels: Record<string, number>;
  open: boolean;
};

/** The organiser's schedule form: season, days, hours, slot length, panels. */
export default function InterviewSchedule({
  eventId,
  data,
  onSaved,
}: {
  eventId: string;
  data: ScheduleAdmin;
  onSaved: () => void;
}) {
  const { call } = useAuth();
  const fresh = (): Draft =>
    data.schedule
      ? {
          seasonId: data.schedule.seasonId,
          days: data.schedule.days,
          dayStart: data.schedule.dayStart,
          dayEnd: data.schedule.dayEnd,
          slotMinutes: data.schedule.slotMinutes,
          panels: data.schedule.panels,
          open: data.schedule.open,
        }
      : {
          seasonId: data.defaultSeasonId ?? "",
          days: [""],
          dayStart: "10:00",
          dayEnd: "16:00",
          slotMinutes: 20,
          panels: {},
          open: true,
        };
  const [d, setD] = useState<Draft>(fresh);
  // Committees of the season picked in the form (may differ from the saved one).
  const [committees, setCommittees] = useState(data.committees);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setD(fresh());
    setCommittees(data.committees);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const pickSeason = async (seasonId: string) => {
    setSaved("");
    // Panel counts belong to the old season's committees: start again.
    setD((x) => ({ ...x, seasonId, panels: {} }));
    try {
      const v = await call<ScheduleAdmin>(`/admin/events/${eventId}/interview-schedule?seasonId=${seasonId}`);
      setCommittees(v.committees);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setSaved("");
    setD((x) => ({ ...x, [k]: v }));
  };

  async function save() {
    setBusy(true);
    setError("");
    try {
      await call(`/admin/events/${eventId}/interview-schedule`, {
        method: "PUT",
        body: JSON.stringify({ ...d, days: d.days.filter(Boolean) }),
      });
      setSaved("Schedule saved.");
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-6 space-y-5 mb-6">
      <h3 className="text-sm font-black uppercase tracking-widest text-slate-500">Interview schedule</h3>
      <div className="grid md:grid-cols-2 gap-4">
        <label className="space-y-1.5">
          <span className={labelCls}>Committees from season</span>
          <select value={d.seasonId} onChange={(e) => void pickSeason(e.target.value)} className={inputCls}>
            {data.seasons.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.status})
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-3 gap-3">
          <label className="space-y-1.5">
            <span className={labelCls}>From</span>
            <input type="time" value={d.dayStart} onChange={(e) => set("dayStart", e.target.value)} className={inputCls} />
          </label>
          <label className="space-y-1.5">
            <span className={labelCls}>To</span>
            <input type="time" value={d.dayEnd} onChange={(e) => set("dayEnd", e.target.value)} className={inputCls} />
          </label>
          <label className="space-y-1.5">
            <span className={labelCls}>Slot (min)</span>
            <input
              type="number"
              min={10}
              max={120}
              value={d.slotMinutes}
              onChange={(e) => set("slotMinutes", Number(e.target.value))}
              className={inputCls}
            />
          </label>
        </div>
      </div>
      <div className="space-y-1.5">
        <span className={labelCls}>Interview days (within the event&apos;s dates)</span>
        <div className="flex flex-wrap gap-2 items-center">
          {d.days.map((day, i) => (
            <span key={i} className="inline-flex items-center gap-1">
              <input
                type="date"
                aria-label={`Interview day ${i + 1}`}
                value={day}
                onChange={(e) => set("days", d.days.map((x, k) => (k === i ? e.target.value : x)))}
                className={`${inputCls} w-44`}
              />
              {d.days.length > 1 && (
                <button
                  type="button"
                  aria-label="Remove day"
                  onClick={() => set("days", d.days.filter((_, k) => k !== i))}
                  className="p-2 text-slate-400 hover:text-red-600"
                >
                  <Trash2 size={14} />
                </button>
              )}
            </span>
          ))}
          {d.days.length < 14 && (
            <Button variant="ghost" onClick={() => set("days", [...d.days, ""])}>
              <Plus size={14} /> Add day
            </Button>
          )}
        </div>
      </div>
      {committees.length > 0 && (
        <div className="space-y-1.5">
          <span className={labelCls}>Parallel interviews per committee</span>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {committees.map((c) => (
              <label key={c.id} className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 text-sm font-bold text-slate-700">
                {c.name}
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={d.panels[c.id] ?? 1}
                  onChange={(e) => set("panels", { ...d.panels, [c.id]: Number(e.target.value) })}
                  className="w-16 px-2 py-1 rounded-lg border border-slate-200"
                />
              </label>
            ))}
          </div>
        </div>
      )}
      {committees.length === 0 && (
        <p className="text-sm text-orange-700 font-bold">
          That season has no committees yet. Add them on the Committees page first.
        </p>
      )}
      <Checkbox checked={d.open} onChange={(v) => set("open", v)} label="Booking open (candidates can pick times)" />
      <ErrorText error={error} />
      {saved && <p className="text-sm font-bold text-green-700">{saved}</p>}
      <Button variant="accent" disabled={busy} onClick={() => void save()}>
        {data.schedule ? "Save schedule" : "Create schedule"}
      </Button>
    </Card>
  );
}
