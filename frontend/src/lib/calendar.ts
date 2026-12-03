export type CalendarAudience = "high_board" | "board" | "both";
export type CalendarCategory = "meeting" | "event" | "deadline" | "other";
export type CalendarColor = "blue" | "orange" | "green" | "purple" | "red" | "slate";

export type CalendarEvent = {
  id: string;
  title: string;
  description: string;
  audience: CalendarAudience;
  category: CalendarCategory;
  color: CalendarColor;
  location: string;
  allDay: boolean;
  startsAt: string;
  endsAt: string;
  createdBy: string | null;
  creatorName: string;
  createdAt: string;
  updatedAt: string;
};

export type CalendarResponse = {
  canManage: boolean;
  audiences: CalendarAudience[];
  events: CalendarEvent[];
};

export const AUDIENCE_LABELS: Record<CalendarAudience, string> = {
  high_board: "High Board",
  board: "Board",
  both: "Board & High Board",
};

export const CATEGORY_LABELS: Record<CalendarCategory, string> = {
  meeting: "Meeting",
  event: "Event",
  deadline: "Deadline",
  other: "Other",
};

export const COLOR_STYLES: Record<
  CalendarColor,
  {
    label: string;
    pill: string;
    block: string;
    swatch: string;
    dot: string;
  }
> = {
  blue: {
    label: "Blue",
    pill: "bg-blue-50 text-blue-900 border-blue-200 hover:bg-blue-100",
    block: "bg-blue-600 text-white border-blue-700 hover:bg-blue-700",
    swatch: "bg-blue-600",
    dot: "bg-blue-600",
  },
  orange: {
    label: "Orange",
    pill: "bg-orange-50 text-orange-900 border-orange-200 hover:bg-orange-100",
    block: "bg-orange-600 text-white border-orange-700 hover:bg-orange-700",
    swatch: "bg-orange-600",
    dot: "bg-orange-600",
  },
  green: {
    label: "Green",
    pill: "bg-emerald-50 text-emerald-900 border-emerald-200 hover:bg-emerald-100",
    block: "bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700",
    swatch: "bg-emerald-600",
    dot: "bg-emerald-600",
  },
  purple: {
    label: "Purple",
    pill: "bg-purple-50 text-purple-900 border-purple-200 hover:bg-purple-100",
    block: "bg-purple-600 text-white border-purple-700 hover:bg-purple-700",
    swatch: "bg-purple-600",
    dot: "bg-purple-600",
  },
  red: {
    label: "Red",
    pill: "bg-red-50 text-red-900 border-red-200 hover:bg-red-100",
    block: "bg-red-600 text-white border-red-700 hover:bg-red-700",
    swatch: "bg-red-600",
    dot: "bg-red-600",
  },
  slate: {
    label: "Slate",
    pill: "bg-slate-100 text-slate-800 border-slate-300 hover:bg-slate-200",
    block: "bg-slate-700 text-white border-slate-800 hover:bg-slate-800",
    swatch: "bg-slate-700",
    dot: "bg-slate-700",
  },
};

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function toDateInput(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function toTimeInput(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function addDays(d: Date, days: number): Date {
  const next = new Date(d);
  next.setDate(next.getDate() + days);
  return next;
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

export function endOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
}

export function startOfWeek(d: Date): Date {
  const s = startOfDay(d);
  return addDays(s, -s.getDay());
}

export function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** Build a 6-week (42-day) grid starting on Sunday of the month's first week. */
export function buildMonthGrid(anchor: Date): Date[] {
  const firstOfMonth = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const gridStart = startOfWeek(firstOfMonth);
  return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
}

export function eventSpansDay(ev: CalendarEvent, day: Date): boolean {
  const ds = startOfDay(day).getTime();
  const de = endOfDay(day).getTime();
  const es = new Date(ev.startsAt).getTime();
  const ee = new Date(ev.endsAt).getTime();
  return es <= de && ee >= ds;
}

export function fmtShortTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function fmtEventRange(ev: CalendarEvent): string {
  const s = new Date(ev.startsAt);
  const e = new Date(ev.endsAt);
  if (ev.allDay) {
    const sStr = s.toLocaleDateString("en-GB", { dateStyle: "medium" });
    const eStr = e.toLocaleDateString("en-GB", { dateStyle: "medium" });
    return sStr === eStr ? `${sStr} · All day` : `${sStr} – ${eStr} · All day`;
  }
  if (sameDay(s, e)) {
    return `${s.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" })} · ${fmtShortTime(ev.startsAt)} – ${fmtShortTime(ev.endsAt)}`;
  }
  return `${s.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })} – ${e.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}`;
}
