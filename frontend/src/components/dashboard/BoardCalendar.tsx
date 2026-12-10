"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  ExternalLink,
  MapPin,
  Plus,
  Trash2,
  User,
  Users,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  ErrorText,
  Field,
  inputCls,
  Modal,
} from "@/components/dashboard/ui";
import {
  addDays,
  AUDIENCE_LABELS,
  buildMonthGrid,
  type CalendarAudience,
  type CalendarCategory,
  type CalendarColor,
  type CalendarEvent,
  CATEGORY_LABELS,
  COLOR_STYLES,
  endOfDay,
  eventSpansDay,
  fmtEventRange,
  fmtShortTime,
  pad2,
  sameDay,
  startOfDay,
  startOfWeek,
  toDateInput,
  toTimeInput,
} from "@/lib/calendar";

export type CalendarView = "month" | "week" | "day";

export type EventPayload = {
  title: string;
  description: string;
  audience: CalendarAudience;
  category: CalendarCategory;
  color: CalendarColor;
  location: string;
  allDay: boolean;
  startsAt: string;
  endsAt: string;
};

type Props = {
  events: CalendarEvent[];
  canManage: boolean;
  allowedAudiences: CalendarAudience[];
  view: CalendarView;
  anchor: Date;
  onViewChange: (v: CalendarView) => void;
  onAnchorChange: (d: Date) => void;
  onCreate: (payload: EventPayload) => Promise<void>;
  onUpdate: (id: string, payload: EventPayload) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const HOUR_HEIGHT = 56; // px per hour in week/day grid

const AUDIENCE_TONE: Record<CalendarAudience, "blue" | "orange" | "green"> = {
  high_board: "orange",
  board: "blue",
  both: "green",
};

type FormState = {
  title: string;
  description: string;
  audience: CalendarAudience;
  category: CalendarCategory;
  color: CalendarColor;
  location: string;
  allDay: boolean;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
};

function defaultForm(date: Date, hour?: number): FormState {
  const start = new Date(date);
  if (hour !== undefined) {
    start.setHours(hour, 0, 0, 0);
  } else {
    start.setHours(10, 0, 0, 0);
  }
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return {
    title: "",
    description: "",
    audience: "both",
    category: "meeting",
    color: "blue",
    location: "",
    allDay: false,
    startDate: toDateInput(start),
    startTime: toTimeInput(start),
    endDate: toDateInput(end),
    endTime: toTimeInput(end),
  };
}

function formFromEvent(ev: CalendarEvent): FormState {
  const s = new Date(ev.startsAt);
  const e = new Date(ev.endsAt);
  return {
    title: ev.title,
    description: ev.description,
    audience: ev.audience,
    category: ev.category,
    color: ev.color,
    location: ev.location,
    allDay: ev.allDay,
    startDate: toDateInput(s),
    startTime: toTimeInput(s),
    endDate: toDateInput(e),
    endTime: toTimeInput(e),
  };
}

/** Position overlapping timed events on a given day into non-overlapping columns. */
function layoutDayEvents(dayEvents: CalendarEvent[], day: Date) {
  const ds = startOfDay(day).getTime();
  const de = endOfDay(day).getTime();
  const items = dayEvents
    .map((ev) => {
      const s = Math.max(new Date(ev.startsAt).getTime(), ds);
      const e = Math.min(new Date(ev.endsAt).getTime(), de);
      const startMin = Math.max(0, (s - ds) / 60_000);
      const endMin = Math.max(startMin + 25, (e - ds) / 60_000);
      return { ev, startMin, endMin };
    })
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);

  const placed: {
    ev: CalendarEvent;
    startMin: number;
    endMin: number;
    col: number;
    cols: number;
  }[] = [];

  // Group into connected overlapping clusters
  let cluster: typeof items = [];
  let clusterEnd = -1;
  const flush = () => {
    if (!cluster.length) return;
    const colEnds: number[] = [];
    const assigned = cluster.map((item) => {
      let col = colEnds.findIndex((end) => end <= item.startMin);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(item.endMin);
      } else {
        colEnds[col] = item.endMin;
      }
      return { ...item, col };
    });
    const cols = colEnds.length;
    for (const a of assigned) placed.push({ ...a, cols });
    cluster = [];
    clusterEnd = -1;
  };

  for (const item of items) {
    if (cluster.length && item.startMin >= clusterEnd) flush();
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.endMin);
  }
  flush();
  return placed;
}

export default function BoardCalendar({
  events,
  canManage,
  allowedAudiences,
  view,
  anchor,
  onViewChange,
  onAnchorChange,
  onCreate,
  onUpdate,
  onDelete,
}: Props) {
  const [audienceFilter, setAudienceFilter] = useState<CalendarAudience | "all">("all");
  const [selected, setSelected] = useState<CalendarEvent | null>(null);
  const [editing, setEditing] = useState<CalendarEvent | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FormState>(() => defaultForm(new Date()));
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const today = useMemo(() => new Date(), []);

  useEffect(() => {
    if ((view === "week" || view === "day") && scrollRef.current) {
      scrollRef.current.scrollTop = 8 * HOUR_HEIGHT - 16;
    }
  }, [view]);

  const filteredEvents = useMemo(
    () =>
      audienceFilter === "all"
        ? events
        : events.filter((e) => e.audience === audienceFilter),
    [events, audienceFilter],
  );

  const navigate = (dir: -1 | 1) => {
    if (view === "month") {
      onAnchorChange(new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1));
    } else if (view === "week") {
      onAnchorChange(addDays(anchor, dir * 7));
    } else {
      onAnchorChange(addDays(anchor, dir));
    }
  };

  const title = useMemo(() => {
    if (view === "month") {
      return anchor.toLocaleDateString("en-US", { month: "long", year: "numeric" });
    }
    if (view === "day") {
      return anchor.toLocaleDateString("en-US", {
        weekday: "long",
        month: "short",
        day: "numeric",
        year: "numeric",
      });
    }
    const ws = startOfWeek(anchor);
    const we = addDays(ws, 6);
    const sameMonth = ws.getMonth() === we.getMonth();
    return sameMonth
      ? `${ws.toLocaleDateString("en-US", { month: "short" })} ${ws.getDate()} – ${we.getDate()}, ${we.getFullYear()}`
      : `${ws.toLocaleDateString("en-US", { month: "short", day: "numeric" })} – ${we.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
  }, [view, anchor]);

  const openCreate = (date: Date, hour?: number) => {
    if (!canManage) return;
    setEditing(null);
    setForm(defaultForm(date, hour));
    setFormError("");
    setFormOpen(true);
  };

  const openEdit = (ev: CalendarEvent) => {
    setSelected(null);
    setEditing(ev);
    setForm(formFromEvent(ev));
    setFormError("");
    setFormOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");
    if (!form.title.trim()) {
      setFormError("Please enter an event title.");
      return;
    }

    const startsAt = form.allDay
      ? new Date(`${form.startDate}T00:00:00`)
      : new Date(`${form.startDate}T${form.startTime || "00:00"}:00`);
    const endsAt = form.allDay
      ? new Date(`${form.endDate}T23:59:59`)
      : new Date(`${form.endDate}T${form.endTime || "23:59"}:00`);

    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) {
      setFormError("Please enter valid start and end dates.");
      return;
    }
    if (form.allDay ? endsAt < startsAt : endsAt <= startsAt) {
      setFormError("End time must be after start time.");
      return;
    }

    const payload: EventPayload = {
      title: form.title.trim(),
      description: form.description.trim(),
      audience: form.audience,
      category: form.category,
      color: form.color,
      location: form.location.trim(),
      allDay: form.allDay,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
    };

    setBusy(true);
    try {
      if (editing) await onUpdate(editing.id, payload);
      else await onCreate(payload);
      setFormOpen(false);
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (ev: CalendarEvent) => {
    if (!confirm(`Delete "${ev.title}"?`)) return;
    setBusy(true);
    try {
      await onDelete(ev.id);
      setSelected(null);
    } finally {
      setBusy(false);
    }
  };

  const monthDays = useMemo(() => buildMonthGrid(anchor), [anchor]);
  const weekDays = useMemo(() => {
    const ws = startOfWeek(anchor);
    return Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  }, [anchor]);

  const nowMinutes = today.getHours() * 60 + today.getMinutes();

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <Card className="p-4 md:p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <Button
            variant="ghost"
            onClick={() => onAnchorChange(new Date())}
            className="!px-4 !py-2.5"
          >
            Today
          </Button>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => navigate(-1)}
              aria-label="Previous"
              className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-blue-900 transition-colors"
            >
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              onClick={() => navigate(1)}
              aria-label="Next"
              className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-blue-900 transition-colors"
            >
              <ChevronRight size={18} />
            </button>
          </div>
          <h3 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight ml-1">
            {title}
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {allowedAudiences.length > 1 && (
            <div className="flex items-center bg-slate-100 p-1 rounded-xl gap-1">
              <button
                type="button"
                onClick={() => setAudienceFilter("all")}
                className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                  audienceFilter === "all"
                    ? "bg-white text-blue-900 shadow-sm"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                All
              </button>
              {allowedAudiences.map((aud) => (
                <button
                  key={aud}
                  type="button"
                  onClick={() => setAudienceFilter(aud)}
                  className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                    audienceFilter === aud
                      ? "bg-white text-blue-900 shadow-sm"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  {AUDIENCE_LABELS[aud]}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center bg-slate-100 p-1 rounded-xl gap-1">
            {(["month", "week", "day"] as CalendarView[]).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => onViewChange(v)}
                className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                  view === v
                    ? "bg-blue-900 text-white shadow-sm"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {v}
              </button>
            ))}
          </div>

          {canManage && (
            <Button
              variant="accent"
              onClick={() => openCreate(anchor)}
              className="!px-4 !py-2.5"
            >
              <Plus size={16} /> New Event
            </Button>
          )}
        </div>
      </Card>

      {/* Month View */}
      {view === "month" && (
        <Card className="overflow-hidden">
          <div className="grid grid-cols-7 border-b border-slate-100 bg-slate-50/70">
            {WEEKDAYS.map((d) => (
              <div
                key={d}
                className="py-3 text-center text-[10px] font-black uppercase tracking-widest text-slate-500"
              >
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {monthDays.map((day, idx) => {
              const inMonth = day.getMonth() === anchor.getMonth();
              const isToday = sameDay(day, today);
              const dayEvents = filteredEvents.filter((ev) => eventSpansDay(ev, day));
              const visible = dayEvents.slice(0, 3);
              const extra = dayEvents.length - visible.length;

              return (
                <div
                  key={idx}
                  onClick={() => openCreate(day)}
                  className={`min-h-[112px] sm:min-h-[130px] border-b border-r border-slate-100 p-2 transition-colors ${
                    canManage ? "cursor-pointer hover:bg-slate-50/80" : ""
                  } ${!inMonth ? "bg-slate-50/40" : "bg-white"}`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span
                      className={`w-7 h-7 flex items-center justify-center rounded-full text-xs font-black ${
                        isToday
                          ? "bg-orange-600 text-white"
                          : inMonth
                            ? "text-slate-800"
                            : "text-slate-400"
                      }`}
                    >
                      {day.getDate()}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {visible.map((ev) => {
                      const style = COLOR_STYLES[ev.color] ?? COLOR_STYLES.blue;
                      return (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelected(ev);
                          }}
                          className={`w-full text-left px-2 py-1 rounded-lg border text-[11px] font-bold truncate flex items-center gap-1.5 transition-colors ${style.pill}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${style.dot}`} />
                          {!ev.allDay && (
                            <span className="opacity-75 shrink-0 hidden sm:inline">
                              {fmtShortTime(ev.startsAt)}
                            </span>
                          )}
                          <span className="truncate">{ev.title}</span>
                        </button>
                      );
                    })}
                    {extra > 0 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onAnchorChange(day);
                          onViewChange("day");
                        }}
                        className="w-full text-left px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-blue-900 hover:text-orange-600"
                      >
                        +{extra} more
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Week & Day Views */}
      {(view === "week" || view === "day") && (() => {
        const cols = view === "week" ? weekDays : [anchor];
        return (
          <Card className="overflow-hidden">
            {/* Day headers */}
            <div
              className="grid border-b border-slate-100 bg-slate-50/70"
              style={{ gridTemplateColumns: `64px repeat(${cols.length}, minmax(0, 1fr))` }}
            >
              <div className="p-3 text-[10px] font-black uppercase tracking-widest text-slate-400 flex items-end justify-end">
                GMT
              </div>
              {cols.map((day, idx) => {
                const isToday = sameDay(day, today);
                return (
                  <div
                    key={idx}
                    className="py-3 px-2 text-center border-l border-slate-100"
                  >
                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                      {WEEKDAYS[day.getDay()]}
                    </p>
                    <span
                      className={`mt-1 inline-flex w-8 h-8 items-center justify-center rounded-full text-sm font-black ${
                        isToday ? "bg-orange-600 text-white" : "text-slate-900"
                      }`}
                    >
                      {day.getDate()}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* All-day row */}
            <div
              className="grid border-b border-slate-200 bg-white"
              style={{ gridTemplateColumns: `64px repeat(${cols.length}, minmax(0, 1fr))` }}
            >
              <div className="p-2 text-[10px] font-black uppercase tracking-wider text-slate-400 flex items-center justify-end">
                All day
              </div>
              {cols.map((day, idx) => {
                const allDayEvents = filteredEvents.filter(
                  (ev) => ev.allDay && eventSpansDay(ev, day),
                );
                return (
                  <div
                    key={idx}
                    className="p-1.5 border-l border-slate-100 space-y-1 min-h-[36px]"
                  >
                    {allDayEvents.map((ev) => {
                      const style = COLOR_STYLES[ev.color] ?? COLOR_STYLES.blue;
                      return (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => setSelected(ev)}
                          className={`w-full text-left px-2 py-1 rounded-lg border text-[11px] font-bold truncate ${style.block}`}
                        >
                          {ev.title}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>

            {/* Hourly grid */}
            <div ref={scrollRef} className="max-h-[640px] overflow-y-auto">
              <div
                className="grid relative"
                style={{ gridTemplateColumns: `64px repeat(${cols.length}, minmax(0, 1fr))` }}
              >
                {/* Time gutter */}
                <div>
                  {HOURS.map((h) => (
                    <div
                      key={h}
                      style={{ height: HOUR_HEIGHT }}
                      className="pr-2 -mt-2 text-right text-[10px] font-bold text-slate-400 select-none"
                    >
                      {h === 0 ? "" : `${pad2(h)}:00`}
                    </div>
                  ))}
                </div>

                {/* Day columns */}
                {cols.map((day, idx) => {
                  const timedEvents = filteredEvents.filter(
                    (ev) => !ev.allDay && eventSpansDay(ev, day),
                  );
                  const placed = layoutDayEvents(timedEvents, day);
                  const isToday = sameDay(day, today);

                  return (
                    <div
                      key={idx}
                      className="relative border-l border-slate-100"
                      style={{ height: HOURS.length * HOUR_HEIGHT }}
                    >
                      {HOURS.map((h) => (
                        <div
                          key={h}
                          onClick={() => openCreate(day, h)}
                          style={{ height: HOUR_HEIGHT }}
                          className={`border-b border-slate-100 ${
                            canManage ? "cursor-pointer hover:bg-blue-50/40" : ""
                          }`}
                        />
                      ))}

                      {/* Current time indicator */}
                      {isToday && (
                        <div
                          style={{ top: (nowMinutes / 60) * HOUR_HEIGHT }}
                          className="absolute left-0 right-0 z-10 pointer-events-none flex items-center"
                        >
                          <span className="w-2.5 h-2.5 rounded-full bg-orange-600 -ml-1.5" />
                          <div className="flex-1 h-0.5 bg-orange-600" />
                        </div>
                      )}

                      {/* Timed events */}
                      {placed.map(({ ev, startMin, endMin, col, cols: totalCols }) => {
                        const style = COLOR_STYLES[ev.color] ?? COLOR_STYLES.blue;
                        const top = (startMin / 60) * HOUR_HEIGHT;
                        const height = Math.max(24, ((endMin - startMin) / 60) * HOUR_HEIGHT);
                        const widthPct = 100 / totalCols;
                        const leftPct = col * widthPct;

                        return (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelected(ev);
                            }}
                            style={{
                              top: `${top}px`,
                              height: `${height}px`,
                              left: `calc(${leftPct}% + 2px)`,
                              width: `calc(${widthPct}% - 4px)`,
                            }}
                            className={`absolute z-10 rounded-xl border px-2.5 py-1.5 text-left shadow-sm overflow-hidden transition-colors ${style.block}`}
                          >
                            <p className="text-xs font-black truncate leading-tight">
                              {ev.title}
                            </p>
                            {height >= 40 && (
                              <p className="text-[10px] opacity-90 truncate mt-0.5">
                                {fmtShortTime(ev.startsAt)} – {fmtShortTime(ev.endsAt)}
                              </p>
                            )}
                            {height >= 58 && ev.location && (
                              <p className="text-[10px] opacity-80 truncate">
                                {ev.location}
                              </p>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          </Card>
        );
      })()}

      {/* Event Detail Modal */}
      {selected && (
        <Modal onClose={() => setSelected(null)} title="Event Details">
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`w-3 h-3 rounded-full ${(COLOR_STYLES[selected.color] ?? COLOR_STYLES.blue).dot}`}
              />
              <Badge tone={AUDIENCE_TONE[selected.audience]}>
                <Users size={11} className="inline mr-1 -mt-0.5" />
                {AUDIENCE_LABELS[selected.audience]}
              </Badge>
              <Badge tone="slate">{CATEGORY_LABELS[selected.category]}</Badge>
            </div>

            <h4 className="text-2xl font-black text-slate-900 tracking-tight">
              {selected.title}
            </h4>

            <div className="space-y-2.5 text-sm text-slate-600">
              <div className="flex items-start gap-3">
                <Clock size={16} className="text-blue-900 mt-0.5 shrink-0" />
                <span className="font-semibold">{fmtEventRange(selected)}</span>
              </div>

              {selected.location && (
                <div className="flex items-start gap-3">
                  <MapPin size={16} className="text-orange-600 mt-0.5 shrink-0" />
                  {/^https?:\/\//i.test(selected.location) ? (
                    <a
                      href={selected.location}
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-blue-900 hover:text-orange-600 underline inline-flex items-center gap-1 break-all"
                    >
                      {selected.location} <ExternalLink size={13} />
                    </a>
                  ) : (
                    <span className="font-semibold">{selected.location}</span>
                  )}
                </div>
              )}

              <div className="flex items-start gap-3">
                <User size={16} className="text-slate-400 mt-0.5 shrink-0" />
                <span>Created by {selected.creatorName}</span>
              </div>
            </div>

            {selected.description && (
              <div className="bg-slate-50 rounded-2xl p-4 text-sm text-slate-700 whitespace-pre-wrap border border-slate-100">
                {selected.description}
              </div>
            )}

            {canManage && (
              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() => void handleDelete(selected)}
                >
                  <Trash2 size={14} /> Delete
                </Button>
                <Button variant="primary" onClick={() => openEdit(selected)}>
                  <Edit3 size={14} /> Edit
                </Button>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Create / Edit Event Modal */}
      {formOpen && (
        <Modal
          onClose={() => setFormOpen(false)}
          title={editing ? "Edit Event" : "New Calendar Event"}
        >
          <form method="post" onSubmit={handleSubmit} className="space-y-4">
          <Field label="Title" id="cal-title">
            <input
              id="cal-title"
              className={inputCls}
              placeholder="e.g. High Board Weekly Sync"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              required
            />
          </Field>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Audience" id="cal-audience">
              <select
                id="cal-audience"
                className={inputCls}
                value={form.audience}
                onChange={(e) =>
                  setForm({ ...form, audience: e.target.value as CalendarAudience })
                }
              >
                <option value="both">Both (Board & High Board)</option>
                <option value="high_board">High Board Only</option>
                <option value="board">Board Only</option>
              </select>
            </Field>

            <Field label="Category" id="cal-category">
              <select
                id="cal-category"
                className={inputCls}
                value={form.category}
                onChange={(e) =>
                  setForm({ ...form, category: e.target.value as CalendarCategory })
                }
              >
                {(Object.keys(CATEGORY_LABELS) as CalendarCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <div className="space-y-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">
              Color
            </span>
            <div className="flex items-center gap-2.5">
              {(Object.keys(COLOR_STYLES) as CalendarColor[]).map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={COLOR_STYLES[c].label}
                  onClick={() => setForm({ ...form, color: c })}
                  className={`w-7 h-7 rounded-full transition-transform ${COLOR_STYLES[c].swatch} ${
                    form.color === c ? "ring-2 ring-offset-2 ring-slate-900 scale-110" : ""
                  }`}
                />
              ))}
            </div>
          </div>

          <Checkbox
            checked={form.allDay}
            onChange={(allDay) => setForm({ ...form, allDay })}
            label="All-day event"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Start Date" id="cal-start-date">
              <input
                id="cal-start-date"
                type="date"
                className={inputCls}
                value={form.startDate}
                onChange={(e) =>
                  setForm({
                    ...form,
                    startDate: e.target.value,
                    endDate: form.endDate < e.target.value ? e.target.value : form.endDate,
                  })
                }
                required
              />
            </Field>
            {!form.allDay && (
              <Field label="Start Time" id="cal-start-time">
                <input
                  id="cal-start-time"
                  type="time"
                  className={inputCls}
                  value={form.startTime}
                  onChange={(e) => setForm({ ...form, startTime: e.target.value })}
                  required
                />
              </Field>
            )}
            <Field label="End Date" id="cal-end-date">
              <input
                id="cal-end-date"
                type="date"
                className={inputCls}
                value={form.endDate}
                onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                required
              />
            </Field>
            {!form.allDay && (
              <Field label="End Time" id="cal-end-time">
                <input
                  id="cal-end-time"
                  type="time"
                  className={inputCls}
                  value={form.endTime}
                  onChange={(e) => setForm({ ...form, endTime: e.target.value })}
                  required
                />
              </Field>
            )}
          </div>

          <Field label="Location or Meeting Link" id="cal-location">
            <input
              id="cal-location"
              className={inputCls}
              placeholder="e.g. https://meet.google.com/... or Room 204"
              value={form.location}
              onChange={(e) => setForm({ ...form, location: e.target.value })}
            />
          </Field>

          <Field label="Description" id="cal-desc">
            <textarea
              id="cal-desc"
              rows={3}
              className={inputCls}
              placeholder="Agenda, notes, or preparation details..."
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </Field>

          <p className="text-xs text-slate-400">
            Targeted Board / High Board members will receive an email notification when you save.
          </p>

          <ErrorText error={formError} />

          <div className="flex items-center justify-end gap-3 pt-2">
            <Button type="button" variant="ghost" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="accent" disabled={busy}>
              {busy ? "Saving..." : editing ? "Save Changes" : "Create Event"}
            </Button>
          </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
