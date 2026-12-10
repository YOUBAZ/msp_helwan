/** Interview slot rules, all in Cairo local time (Egypt observes DST). */
import { cairoDate } from '../timeline';

export type ScheduleRules = {
  days: string[];
  dayStart: string;
  dayEnd: string;
  slotMinutes: number;
};

export const HOLD_MINUTES = 15;
/**
 * A candidate can't move or cancel an interview they already have closer
 * than this. Booking has no such limit: any time that hasn't started can be
 * picked (see freeSlots).
 */
export const CHANGE_CUTOFF_MS = 24 * 3600 * 1000;

export const isRecruitment = (e: { category: string }) =>
  e.category.trim().toLowerCase() === 'recruitment';

const offsetFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Africa/Cairo',
  timeZoneName: 'longOffset',
});

/** Cairo's UTC offset (minutes) at an instant, e.g. 120 or 180. */
function cairoOffset(at: Date): number {
  const name =
    offsetFmt.formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ??
    'GMT+02:00';
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name);
  if (!m) return 0;
  const mins = Number(m[2]) * 60 + Number(m[3] ?? 0);
  return m[1] === '-' ? -mins : mins;
}

/** Cairo wall-clock date + time → UTC instant. */
export function cairoLocalToUtc(day: string, hhmm: string): Date {
  const [y, mo, d] = day.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  // Guess with today's offset, then correct with the offset at the guess.
  let at = new Date(wall - cairoOffset(new Date(wall)) * 60_000);
  at = new Date(wall - cairoOffset(at) * 60_000);
  return at;
}

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

const hhmm = (mins: number) =>
  `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

/** Every slot start, sorted; a slot must end by `dayEnd`. */
export function slotStarts(r: ScheduleRules): Date[] {
  const out: Date[] = [];
  const end = minutes(r.dayEnd);
  for (const day of r.days) {
    for (
      let t = minutes(r.dayStart);
      t + r.slotMinutes <= end;
      t += r.slotMinutes
    ) {
      out.push(cairoLocalToUtc(day, hhmm(t)));
    }
  }
  return out.sort((a, b) => a.getTime() - b.getTime());
}

/**
 * Free slot starts for one committee: not started yet, not blocked, not full.
 * How soon a slot starts doesn't matter, so candidates see every place the
 * organisers' board shows as free.
 */
export function freeSlots(p: {
  slots: Date[];
  panels: number;
  blocked: Set<number>;
  taken: Map<number, number>;
  now: Date;
}): Date[] {
  const nowMs = p.now.getTime();
  return p.slots.filter(
    (s) =>
      s.getTime() > nowMs &&
      !p.blocked.has(s.getTime()) &&
      (p.taken.get(s.getTime()) ?? 0) < p.panels,
  );
}

/** True when every day lies within the event's Cairo dates. */
export function daysWithinEvent(
  days: string[],
  e: { startsAt: Date; endsAt: Date | null },
): boolean {
  const first = cairoDate(e.startsAt);
  const last = cairoDate(e.endsAt ?? e.startsAt);
  return days.every((d) => d >= first && d <= last);
}
