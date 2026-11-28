import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, count, desc, eq, gt, isNull, lt, ne } from 'drizzle-orm';
import {
  type Committee,
  CommitteesService,
} from '../../committees/committees.service';
import { ConfigService } from '@nestjs/config';
import { frontendUrl } from '../../common/frontend-url';
import { DB, type Database } from '../../db/database';
import { MailService } from '../../mail/mail.service';
import {
  interviewBookedEmail,
  interviewCancelledEmail,
  interviewMovedEmail,
} from '../emails';
import { ticketUrl } from '../tickets';
import type { Tx } from '../../db/reorder';
import { lockEvent } from '../lock';
import {
  eventRegistrations,
  events,
  interviewBlocks,
  interviewBookings,
  interviewHolds,
  interviewSchedules,
  seasons,
} from '../../db/schema';
import type { ScheduleDto } from './dto';
import {
  CHANGE_CUTOFF_MS,
  daysWithinEvent,
  freeSlots,
  HOLD_MINUTES,
  isRecruitment,
  type ScheduleRules,
  slotStarts,
} from './slots';

const NOT_OPEN = "Interview booking isn't open yet.";
const NO_SEAT = 'You can book once you have a seat.';
const LOCKED =
  'Your interview is less than 24 hours away. Please contact the club to change it.';
const CLASH = 'You have another interview at that time.';
const TAKEN = 'That time was just taken — pick another.';
const NOT_BOOKABLE = "That time can't be booked. Pick one of the free times.";

type Conn = Tx | Database;
/** committeeId → (slot ms → places used). */
export type Taken = Map<string, Map<number, number>>;

type EventRow = typeof events.$inferSelect;
type Registration = typeof eventRegistrations.$inferSelect;

/** A booked interview, as shown in emails and lists. */
export type BookingBrief = {
  committeeId: string;
  committee: string;
  startsAt: string;
};
export type LostPick = {
  committeeId: string;
  startsAt: string;
  reason: 'taken' | 'invalid';
};
/** What booking needs, read before a transaction (see hold()). */
export type BookingPlan = { row: ScheduleRow; list: Committee[] };
type SeasonRow = typeof seasons.$inferSelect;
export type ScheduleRow = typeof interviewSchedules.$inferSelect;

const seasonInfo = (s: SeasonRow) => ({
  id: s.id,
  number: s.number,
  name: s.name,
  status: s.status,
});

export const rulesOf = (s: ScheduleRow): ScheduleRules => ({
  days: s.days,
  dayStart: s.dayStart,
  dayEnd: s.dayEnd,
  slotMinutes: s.slotMinutes,
});

export const panelsFor = (s: ScheduleRow, committeeId: string) =>
  s.panels[committeeId] ?? 1;

@Injectable()
export class InterviewsService {
  private readonly site: string;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly committees: CommitteesService,
    private readonly mail: MailService,
    config: ConfigService,
  ) {
    this.site = frontendUrl(config);
  }

  /** The candidate's interviews page. */
  bookingLink(code: string) {
    return `${ticketUrl(this.site, code)}/interviews`;
  }

  // ---------- Lookups ----------

  async event(eventId: string): Promise<EventRow> {
    const [e] = await this.db
      .select()
      .from(events)
      .where(eq(events.id, eventId));
    if (!e) throw new NotFoundException('Event not found.');
    return e;
  }

  async scheduleRow(
    eventId: string,
    conn: Conn = this.db,
  ): Promise<ScheduleRow | null> {
    const [s] = await conn
      .select()
      .from(interviewSchedules)
      .where(eq(interviewSchedules.eventId, eventId));
    return s ?? null;
  }

  committeesOf(seasonId: string): Promise<Committee[]> {
    return this.committees.ofSeason(seasonId);
  }

  private async season(id: string) {
    const [s] = await this.db.select().from(seasons).where(eq(seasons.id, id));
    if (!s) throw new BadRequestException('Season not found.');
    return s;
  }

  // ---------- Schedule (interviews.manage) ----------

  async scheduleView(eventId: string) {
    await this.event(eventId);
    const row = await this.scheduleRow(eventId);
    const all = await this.db
      .select()
      .from(seasons)
      .orderBy(desc(seasons.number));
    const fallback =
      all.find((s) => s.status === 'current') ??
      all.find((s) => s.status !== 'draft') ??
      all[0];
    const seasonId = row?.seasonId ?? fallback?.id ?? null;
    const blocks = await this.db
      .select()
      .from(interviewBlocks)
      .where(eq(interviewBlocks.eventId, eventId));
    return {
      schedule: row ? await this.toView(row) : null,
      seasons: all.map(seasonInfo),
      defaultSeasonId: fallback?.id ?? null,
      committees: seasonId ? await this.committeesOf(seasonId) : [],
      blocks: blocks
        .map((b) => ({
          committeeId: b.committeeId,
          startsAt: b.startsAt.toISOString(),
        }))
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
    };
  }

  async toView(row: ScheduleRow) {
    return {
      seasonId: row.seasonId,
      season: seasonInfo(await this.season(row.seasonId)),
      days: row.days,
      dayStart: row.dayStart,
      dayEnd: row.dayEnd,
      slotMinutes: row.slotMinutes,
      panels: row.panels,
      open: row.open,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async saveSchedule(eventId: string, dto: ScheduleDto) {
    const e = await this.event(eventId);
    if (!isRecruitment(e)) {
      throw new BadRequestException(
        'Interview booking is only for events in the Recruitment category.',
      );
    }
    await this.season(dto.seasonId);
    const days = [...new Set(dto.days)].sort();
    if (!daysWithinEvent(days, e)) {
      throw new BadRequestException(
        "Interview days must be between the event's start and end dates.",
      );
    }
    if (dto.dayStart >= dto.dayEnd) {
      throw new BadRequestException(
        'The end time must be after the start time.',
      );
    }
    const own = new Set(
      (await this.committeesOf(dto.seasonId)).map((c) => c.id),
    );
    const panels: Record<string, number> = {};
    for (const [id, n] of Object.entries(dto.panels)) {
      if (!own.has(id)) {
        throw new BadRequestException("A committee isn't part of that season.");
      }
      if (!Number.isInteger(n) || n < 1 || n > 10) {
        throw new BadRequestException('Parallel panels must be 1–10.');
      }
      if (n !== 1) panels[id] = n;
    }
    const existing = await this.scheduleRow(eventId);
    if (existing && existing.seasonId !== dto.seasonId) {
      const [b] = await this.db
        .select({ n: count() })
        .from(interviewBookings)
        .where(eq(interviewBookings.eventId, eventId));
      if (Number(b.n) > 0) {
        throw new BadRequestException('Cancel the existing bookings first.');
      }
    }
    const values = {
      eventId,
      seasonId: dto.seasonId,
      days,
      dayStart: dto.dayStart,
      dayEnd: dto.dayEnd,
      slotMinutes: dto.slotMinutes,
      panels,
      open: dto.open,
      updatedAt: new Date(),
    };
    const [row] = await this.db
      .insert(interviewSchedules)
      .values(values)
      .onConflictDoUpdate({ target: interviewSchedules.eventId, set: values })
      .returning();
    return this.toView(row);
  }

  async setBlock(
    eventId: string,
    b: { committeeId: string | null; startsAt: string },
    blocked: boolean,
  ) {
    const row = await this.scheduleRow(eventId);
    if (!row) throw new BadRequestException('Save the schedule first.');
    const at = new Date(b.startsAt);
    if (!slotStarts(rulesOf(row)).some((s) => s.getTime() === at.getTime())) {
      throw new BadRequestException("That isn't one of the schedule's slots.");
    }
    const committeeId = b.committeeId ?? null;
    if (committeeId) {
      const own = await this.committeesOf(row.seasonId);
      if (!own.some((c) => c.id === committeeId)) {
        throw new BadRequestException("A committee isn't part of that season.");
      }
    }
    const where = and(
      eq(interviewBlocks.eventId, eventId),
      eq(interviewBlocks.startsAt, at),
      committeeId
        ? eq(interviewBlocks.committeeId, committeeId)
        : isNull(interviewBlocks.committeeId),
    );
    if (!blocked) {
      await this.db.delete(interviewBlocks).where(where);
      return;
    }
    const [exists] = await this.db.select().from(interviewBlocks).where(where);
    if (!exists) {
      await this.db
        .insert(interviewBlocks)
        .values({ eventId, committeeId, startsAt: at });
    }
  }

  // ---------- Availability ----------

  /** Why booking isn't possible for this event right now, or null. */
  unavailable(
    e: EventRow,
    row: ScheduleRow | null,
    list: Committee[],
  ): string | null {
    if (!isRecruitment(e) || !e.published || e.cancelledAt) return NOT_OPEN;
    if (!row || !row.open || list.length === 0) return NOT_OPEN;
    return null;
  }

  /** Bookings plus unexpired holds of other browsers, per committee and slot. */
  async taken(
    conn: Conn,
    eventId: string,
    now: Date,
    exceptToken?: string,
  ): Promise<Taken> {
    const out: Taken = new Map();
    const add = (committeeId: string, at: Date) => {
      const m = out.get(committeeId) ?? new Map<number, number>();
      m.set(at.getTime(), (m.get(at.getTime()) ?? 0) + 1);
      out.set(committeeId, m);
    };
    const bookings = await conn
      .select({
        committeeId: interviewBookings.committeeId,
        startsAt: interviewBookings.startsAt,
      })
      .from(interviewBookings)
      .where(eq(interviewBookings.eventId, eventId));
    for (const b of bookings) add(b.committeeId, b.startsAt);
    const holds = await conn
      .select()
      .from(interviewHolds)
      .where(
        and(
          eq(interviewHolds.eventId, eventId),
          gt(interviewHolds.expiresAt, now),
          ...(exceptToken ? [ne(interviewHolds.token, exceptToken)] : []),
        ),
      );
    for (const h of holds) add(h.committeeId, h.startsAt);
    return out;
  }

  /** Blocked slots: for every committee, and per committee. */
  async blocked(conn: Conn, eventId: string) {
    const rows = await conn
      .select()
      .from(interviewBlocks)
      .where(eq(interviewBlocks.eventId, eventId));
    const all = new Set<number>();
    const per = new Map<string, Set<number>>();
    for (const b of rows) {
      if (!b.committeeId) all.add(b.startsAt.getTime());
      else {
        const set = per.get(b.committeeId) ?? new Set<number>();
        set.add(b.startsAt.getTime());
        per.set(b.committeeId, set);
      }
    }
    return (committeeId: string) =>
      new Set([...all, ...(per.get(committeeId) ?? [])]);
  }

  /** Free slot starts (ISO) per committee. */
  async free(
    conn: Conn,
    row: ScheduleRow,
    list: Committee[],
    now: Date,
    exceptToken?: string,
  ): Promise<Record<string, string[]>> {
    const slots = slotStarts(rulesOf(row));
    const taken = await this.taken(conn, row.eventId, now, exceptToken);
    const blockedFor = await this.blocked(conn, row.eventId);
    return Object.fromEntries(
      list.map((c) => [
        c.id,
        freeSlots({
          slots,
          panels: panelsFor(row, c.id),
          blocked: blockedFor(c.id),
          taken: taken.get(c.id) ?? new Map<number, number>(),
          now,
        }).map((d) => d.toISOString()),
      ]),
    );
  }

  /** Is `at` a slot this committee could take (ignoring capacity)? */
  async bookableTime(
    conn: Conn,
    row: ScheduleRow,
    committeeId: string,
    at: Date,
    now: Date,
    ignoreRules = false,
  ): Promise<boolean> {
    if (!slotStarts(rulesOf(row)).some((s) => s.getTime() === at.getTime())) {
      return false;
    }
    if (ignoreRules) return true;
    if (at.getTime() < now.getTime() + CHANGE_CUTOFF_MS) return false;
    return !(await this.blocked(conn, row.eventId))(committeeId).has(
      at.getTime(),
    );
  }

  /** Places used in one committee slot (bookings + other browsers' holds). */
  async used(
    conn: Conn,
    eventId: string,
    committeeId: string,
    at: Date,
    now: Date,
    exceptToken?: string,
  ) {
    const t = await this.taken(conn, eventId, now, exceptToken);
    return t.get(committeeId)?.get(at.getTime()) ?? 0;
  }

  // ---------- Public: registration page ----------

  async publicSlots(eventId: string, token?: string) {
    const e = await this.event(eventId);
    const row = await this.scheduleRow(eventId);
    const list = row ? await this.committeesOf(row.seasonId) : [];
    const reason = this.unavailable(e, row, list);
    const committees = list.map((c) => ({
      id: c.id,
      name: c.name,
      icon: c.icon,
      track: c.track,
    }));
    if (reason || !row) {
      return { open: false, reason, committees: [], free: {}, held: [] };
    }
    const now = new Date();
    const held = token
      ? await this.db
          .select()
          .from(interviewHolds)
          .where(
            and(
              eq(interviewHolds.eventId, eventId),
              eq(interviewHolds.token, token),
              gt(interviewHolds.expiresAt, now),
            ),
          )
      : [];
    return {
      open: true,
      committees,
      free: await this.free(this.db, row, list, now, token),
      held: held.map((h) => ({
        committeeId: h.committeeId,
        startsAt: h.startsAt.toISOString(),
        expiresAt: h.expiresAt.toISOString(),
      })),
    };
  }

  /** Hold a place for 15 minutes for this browser (replaces its hold for the committee). */
  async hold(
    eventId: string,
    committeeId: string,
    token: string,
    startsAt: string,
  ) {
    const now = new Date();
    const at = new Date(startsAt);
    // Committees are read before the transaction: PGlite has one connection,
    // so every query inside it must go through `tx`.
    const before = await this.scheduleRow(eventId);
    const list = before ? await this.committeesOf(before.seasonId) : [];
    return this.db.transaction(async (tx) => {
      const e = await lockEvent(tx, eventId);
      const row = await this.scheduleRow(eventId, tx);
      if (
        this.unavailable(e, row, list) ||
        !row ||
        row.seasonId !== before?.seasonId
      ) {
        throw new BadRequestException(NOT_OPEN);
      }
      if (!list.some((c) => c.id === committeeId)) {
        throw new BadRequestException(NOT_BOOKABLE);
      }
      await tx
        .delete(interviewHolds)
        .where(
          and(
            eq(interviewHolds.eventId, eventId),
            lt(interviewHolds.expiresAt, now),
          ),
        );
      await tx
        .delete(interviewHolds)
        .where(
          and(
            eq(interviewHolds.eventId, eventId),
            eq(interviewHolds.committeeId, committeeId),
            eq(interviewHolds.token, token),
          ),
        );
      if (!(await this.bookableTime(tx, row, committeeId, at, now))) {
        throw new BadRequestException(NOT_BOOKABLE);
      }
      const used = await this.used(tx, eventId, committeeId, at, now, token);
      if (used >= panelsFor(row, committeeId)) {
        throw new ConflictException(TAKEN);
      }
      const expiresAt = new Date(now.getTime() + HOLD_MINUTES * 60_000);
      await tx
        .insert(interviewHolds)
        .values({ eventId, committeeId, startsAt: at, token, expiresAt });
      return {
        committeeId,
        startsAt: at.toISOString(),
        expiresAt: expiresAt.toISOString(),
      };
    });
  }

  async release(eventId: string, committeeId: string, token: string) {
    await this.db
      .delete(interviewHolds)
      .where(
        and(
          eq(interviewHolds.eventId, eventId),
          eq(interviewHolds.committeeId, committeeId),
          eq(interviewHolds.token, token),
        ),
      );
  }

  // ---------- Booking at registration ----------

  /** The schedule and committees when booking is open for this event, else null. */
  async plan(e: EventRow): Promise<BookingPlan | null> {
    const row = await this.scheduleRow(e.id);
    const list = row ? await this.committeesOf(row.seasonId) : [];
    if (this.unavailable(e, row, list) || !row) return null;
    return { row, list };
  }

  async releaseToken(conn: Conn, eventId: string, token?: string) {
    if (!token) return;
    await conn
      .delete(interviewHolds)
      .where(
        and(
          eq(interviewHolds.eventId, eventId),
          eq(interviewHolds.token, token),
        ),
      );
  }

  /**
   * Book each pick on its own: a place this browser holds always works, any
   * other place works while it's free. Lost picks never undo the others.
   */
  async bookPicks(
    tx: Tx,
    plan: BookingPlan,
    r: Registration,
    picks: { committeeId: string; startsAt: string }[],
    token: string | undefined,
    now: Date,
  ): Promise<{ booked: BookingBrief[]; lost: LostPick[] }> {
    const { row, list } = plan;
    const names = new Map(list.map((c) => [c.id, c.name]));
    const taken = await this.taken(tx, row.eventId, now, token);
    const booked: BookingBrief[] = [];
    const lost: LostPick[] = [];
    const times = new Set<number>();
    const seen = new Set<string>();
    for (const p of picks) {
      const at = new Date(p.startsAt);
      const startsAt = at.toISOString();
      const ok =
        names.has(p.committeeId) &&
        !seen.has(p.committeeId) &&
        !times.has(at.getTime()) &&
        (await this.bookableTime(tx, row, p.committeeId, at, now));
      seen.add(p.committeeId);
      if (!ok) {
        lost.push({ committeeId: p.committeeId, startsAt, reason: 'invalid' });
        continue;
      }
      const used = taken.get(p.committeeId) ?? new Map<number, number>();
      if ((used.get(at.getTime()) ?? 0) >= panelsFor(row, p.committeeId)) {
        lost.push({ committeeId: p.committeeId, startsAt, reason: 'taken' });
        continue;
      }
      await tx.insert(interviewBookings).values({
        eventId: row.eventId,
        registrationId: r.id,
        committeeId: p.committeeId,
        startsAt: at,
      });
      used.set(at.getTime(), (used.get(at.getTime()) ?? 0) + 1);
      taken.set(p.committeeId, used);
      times.add(at.getTime());
      booked.push({
        committeeId: p.committeeId,
        committee: names.get(p.committeeId)!,
        startsAt,
      });
    }
    await this.releaseToken(tx, row.eventId, token);
    return { booked, lost };
  }

  // ---------- Candidate: by ticket code ----------

  private async byCode(code: string) {
    const [r] = await this.db
      .select()
      .from(eventRegistrations)
      .where(eq(eventRegistrations.ticketCode, code));
    if (!r) throw new NotFoundException('Ticket not found.');
    return r;
  }

  private async bookingsOf(conn: Conn, registrationId: string) {
    return conn
      .select()
      .from(interviewBookings)
      .where(eq(interviewBookings.registrationId, registrationId))
      .orderBy(interviewBookings.startsAt);
  }

  async ticketView(code: string) {
    const r = await this.byCode(code);
    const e = await this.event(r.eventId);
    const row = await this.scheduleRow(e.id);
    const list = row ? await this.committeesOf(row.seasonId) : [];
    const names = new Map(list.map((c) => [c.id, c.name]));
    const now = new Date();
    const bookings = (await this.bookingsOf(this.db, r.id)).map((b) => ({
      id: b.id,
      committeeId: b.committeeId,
      committee: names.get(b.committeeId) ?? 'Committee',
      startsAt: b.startsAt.toISOString(),
      locked: b.startsAt.getTime() <= now.getTime() + CHANGE_CUTOFF_MS,
    }));
    const reason =
      this.unavailable(e, row, list) ??
      (r.status !== 'confirmed' ? NO_SEAT : null);
    return {
      event: { id: e.id, title: e.title },
      status: r.status,
      open: !reason,
      ...(reason ? { reason } : {}),
      committees: list.map((c) => ({
        id: c.id,
        name: c.name,
        icon: c.icon,
        track: c.track,
      })),
      bookings,
      free: reason || !row ? {} : await this.free(this.db, row, list, now),
    };
  }

  /** Book or reschedule one committee's interview (candidate). */
  async bookByTicket(code: string, committeeId: string, startsAt: string) {
    const r = await this.byCode(code);
    const e0 = await this.event(r.eventId);
    const plan = await this.plan(e0);
    const now = new Date();
    const at = new Date(startsAt);
    let previous: Date | null = null;
    let committee = '';
    const e = await this.db.transaction(async (tx) => {
      const e = await lockEvent(tx, r.eventId);
      const mine = await this.bookingsOf(tx, r.id);
      const existing = mine.find((b) => b.committeeId === committeeId);
      if (
        existing &&
        existing.startsAt.getTime() <= now.getTime() + CHANGE_CUTOFF_MS
      ) {
        throw new BadRequestException(LOCKED);
      }
      const [current] = await tx
        .select()
        .from(eventRegistrations)
        .where(eq(eventRegistrations.id, r.id));
      if (current.status !== 'confirmed') {
        throw new BadRequestException(NO_SEAT);
      }
      const row = await this.scheduleRow(e.id, tx);
      if (!plan || !row || row.seasonId !== plan.row.seasonId) {
        throw new BadRequestException(NOT_OPEN);
      }
      const c = plan.list.find((x) => x.id === committeeId);
      if (!c) throw new BadRequestException(NOT_BOOKABLE);
      committee = c.name;
      if (existing && existing.startsAt.getTime() === at.getTime()) return e;
      if (!(await this.bookableTime(tx, row, committeeId, at, now))) {
        throw new BadRequestException(NOT_BOOKABLE);
      }
      if (
        mine.some(
          (b) =>
            b.committeeId !== committeeId &&
            b.startsAt.getTime() === at.getTime(),
        )
      ) {
        throw new ConflictException(CLASH);
      }
      if (
        (await this.used(tx, e.id, committeeId, at, now)) >=
        panelsFor(row, committeeId)
      ) {
        throw new ConflictException(TAKEN);
      }
      if (existing) {
        previous = existing.startsAt;
        await tx
          .update(interviewBookings)
          .set({ startsAt: at, updatedAt: now, reminderSentAt: null })
          .where(eq(interviewBookings.id, existing.id));
      } else {
        await tx.insert(interviewBookings).values({
          eventId: e.id,
          registrationId: r.id,
          committeeId,
          startsAt: at,
        });
      }
      return e;
    });
    const link = this.bookingLink(code);
    const from = previous as Date | null;
    if (from && from.getTime() !== at.getTime()) {
      await this.mail.send(
        interviewMovedEmail(r, e, committee, from, at, link),
      );
    } else if (!from) {
      await this.mail.send(
        interviewBookedEmail(r, e, { committee, startsAt: at }, link),
      );
    }
    return { committeeId, startsAt: at.toISOString() };
  }

  /** Cancel one committee's interview (candidate). */
  async cancelByTicket(code: string, committeeId: string) {
    const r = await this.byCode(code);
    const e = await this.event(r.eventId);
    const now = new Date();
    const [b] = await this.db
      .select()
      .from(interviewBookings)
      .where(
        and(
          eq(interviewBookings.registrationId, r.id),
          eq(interviewBookings.committeeId, committeeId),
        ),
      );
    if (!b) throw new NotFoundException('Interview not found.');
    if (b.startsAt.getTime() <= now.getTime() + CHANGE_CUTOFF_MS) {
      throw new BadRequestException(LOCKED);
    }
    const row = await this.scheduleRow(e.id);
    const list = row ? await this.committeesOf(row.seasonId) : [];
    await this.db
      .delete(interviewBookings)
      .where(eq(interviewBookings.id, b.id));
    await this.mail.send(
      interviewCancelledEmail(
        r,
        e,
        {
          committee:
            list.find((c) => c.id === committeeId)?.name ?? 'Committee',
          startsAt: b.startsAt,
        },
        false,
        this.bookingLink(code),
      ),
    );
  }
}
