import type { Answers, CommitteeTrack, Question } from "./types";

const TZ = "Africa/Cairo";

export type InterviewCommittee = { id: string; name: string; icon: string; track: CommitteeTrack };
export type Held = { committeeId: string; startsAt: string; expiresAt: string };

/** GET /events/:id/interview-slots */
export type InterviewSlots = {
  open: boolean;
  reason?: string;
  committees: InterviewCommittee[];
  free: Record<string, string[]>;
  held: Held[];
};

export type BookingBrief = { committeeId: string; committee: string; startsAt: string };
export type LostPick = { committeeId: string; startsAt: string; reason: "taken" | "invalid" };

/** GET /tickets/:code/interviews */
export type TicketInterviews = {
  event: { id: string; title: string };
  status: "confirmed" | "waitlisted" | "cancelled";
  open: boolean;
  reason?: string;
  committees: InterviewCommittee[];
  bookings: (BookingBrief & { id: string; locked: boolean })[];
  free: Record<string, string[]>;
};

export type ScheduleView = {
  seasonId: string;
  season: { id: string; number: number; name: string; status: "draft" | "current" | "archived" };
  days: string[];
  dayStart: string;
  dayEnd: string;
  slotMinutes: number;
  panels: Record<string, number>;
  open: boolean;
  updatedAt: string;
};

/** GET /admin/events/:id/interview-schedule */
export type ScheduleAdmin = {
  schedule: ScheduleView | null;
  seasons: { id: string; number: number; name: string; status: "draft" | "current" | "archived" }[];
  defaultSeasonId: string | null;
  committees: { id: string; name: string; track: CommitteeTrack }[];
  blocks: { committeeId: string | null; startsAt: string }[];
};

/** GET /admin/events/:id/interviews */
export type InterviewBoard = {
  event: { id: string; title: string };
  schedule: ScheduleView;
  form: Question[];
  committees: { id: string; name: string; track: CommitteeTrack }[];
  slots: string[];
  bookings: {
    id: string;
    registrationId: string;
    name: string;
    email: string;
    committeeId: string;
    startsAt: string;
    answers: Answers;
    otherInterviews: { committee: string; startsAt: string }[];
  }[];
  needsMoving: string[];
  notBooked?: { registrationId: string; name: string; email: string }[];
};

export type MyInterviews = {
  events: { id: string; title: string; startsAt: string; committees: { id: string; name: string }[] }[];
  manage: boolean;
};

export const isRecruitment = (e: { category: string }) => e.category.trim().toLowerCase() === "recruitment";

/** This browser's hold token (one per tab session). */
export function holdToken(): string {
  const key = "msp_hold_token";
  try {
    const have = sessionStorage.getItem(key);
    if (have) return have;
    const t = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "");
    sessionStorage.setItem(key, t);
    return t;
  } catch {
    return (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "");
  }
}

const dayFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const keyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });

export const slotDay = (iso: string) => dayFmt.format(new Date(iso));
export const slotTime = (iso: string) => timeFmt.format(new Date(iso));
export const slotDayKey = (iso: string) => keyFmt.format(new Date(iso));
export const fmtSlot = (iso: string) => `${slotDay(iso)} · ${slotTime(iso)}`;

/** "Back End 10:00 · DevOps 11:00" */
export const interviewsLine = (list: { committee: string; startsAt: string }[]) =>
  list.map((i) => `${i.committee} ${slotDay(i.startsAt)} ${slotTime(i.startsAt)}`).join(" · ");

/** Group ISO slot starts by Cairo day, keeping order. */
export function byDay(slots: string[]): [string, string[]][] {
  const out = new Map<string, string[]>();
  for (const s of [...slots].sort()) {
    const k = slotDayKey(s);
    out.set(k, [...(out.get(k) ?? []), s]);
  }
  return [...out.entries()];
}
