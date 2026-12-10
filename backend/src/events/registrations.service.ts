import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, asc, count, eq, gt, inArray, isNull, lt, ne } from 'drizzle-orm';
import { uniqueViolation } from '../access/roles.service';
import { frontendUrl } from '../common/frontend-url';
import { DB, type Database } from '../db/database';
import type { Tx } from '../db/reorder';
import {
  eventRegistrations,
  events,
  interviewBookings,
  interviewSchedules,
  users,
} from '../db/schema';
import { PointsService } from '../points/points.service';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import { MailService } from '../mail/mail.service';
import type { UpdateEventDto } from './dto';
import {
  eventCancelledEmail,
  eventChangedEmail,
  interviewReminderEmail,
  notBookedEmail,
  registrationCancelledEmail,
  reminderEmail,
  selfCancelledEmail,
  ticketEmail,
  waitlistedEmail,
} from './emails';
import { EventsService } from './events.service';
import { isRecruitment } from './interviews/slots';
import { lockEvent } from './lock';
import {
  type BookingBrief,
  InterviewsService,
  type LostPick,
} from './interviews/interviews.service';
import {
  type EventRow,
  NO_COUNTS,
  registrationState,
  toPublic,
} from './serialize';
import {
  codeFrom,
  newTicketCode,
  qrDataUrl,
  qrPng,
  ticketUrl,
} from './tickets';
import { eachLimited } from '../common/each-limited';
import { parseForm, type Question, validateAnswers } from './forms';
import {
  cairoDate,
  cairoDateTime,
  phase,
  startsTomorrowInCairo,
} from './timeline';

export type Registration = typeof eventRegistrations.$inferSelect;
export type RegisterInput = {
  name: string;
  email: string;
  answers: unknown;
  interviews?: { committeeId: string; startsAt: string }[];
  holdToken?: string;
};

/** Deleted questions that still have answers, for the list and CSV. */
function removedList(e: EventRow) {
  const live = new Set(e.form.map((q) => q.id));
  return Object.entries(e.removedQuestions)
    .filter(([id]) => !live.has(id))
    .map(([id, title]) => ({ id, title }));
}

const DUPLICATE =
  "You're already registered for this event. We've re-sent your ticket email.";
const DUPLICATE_QUIET =
  "You're already registered for this event. Check your inbox for the ticket email we sent you.";
/** The ticket is re-sent at most once in this time, however often someone asks. */
const RESEND_EVERY_MS = 10 * 60_000;

/** Emails sent at once in bulk sends (matches the SMTP pool size). */
const MAIL_CONCURRENCY = 3;

@Injectable()
export class RegistrationsService {
  private readonly site: string;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly events: EventsService,
    private readonly mail: MailService,
    private readonly points: PointsService,
    private readonly interviews: InterviewsService,
    private readonly limits: RateLimitService,
    config: ConfigService,
  ) {
    this.site = frontendUrl(config);
  }

  link(code: string) {
    return ticketUrl(this.site, code);
  }

  /** The candidate's page for booking and changing interviews. */
  bookingLink(code: string) {
    return `${this.link(code)}/interviews`;
  }

  // ---------- Helpers ----------

  /** Lock the event row for the rest of the transaction (seat changes are serialised). */
  private lockEvent(tx: Tx, eventId: string): Promise<EventRow> {
    return lockEvent(tx, eventId);
  }

  private async confirmedCount(tx: Tx | Database, eventId: string) {
    const [r] = await tx
      .select({ n: count() })
      .from(eventRegistrations)
      .where(
        and(
          eq(eventRegistrations.eventId, eventId),
          eq(eventRegistrations.status, 'confirmed'),
        ),
      );
    return Number(r.n);
  }

  /** 1-based place on the waiting list. */
  private async position(r: Registration) {
    if (r.status !== 'waitlisted') return null;
    const [x] = await this.db
      .select({ n: count() })
      .from(eventRegistrations)
      .where(
        and(
          eq(eventRegistrations.eventId, r.eventId),
          eq(eventRegistrations.status, 'waitlisted'),
          lt(eventRegistrations.createdAt, r.createdAt),
        ),
      );
    return Number(x.n) + 1;
  }

  /**
   * Fill free seats from the waiting list, oldest first. Must run inside a
   * transaction that has locked the event. Returns the people promoted.
   */
  async promoteWaitlist(tx: Tx, e: EventRow): Promise<Registration[]> {
    const confirmed = await this.confirmedCount(tx, e.id);
    const free =
      e.capacity === null ? Number.MAX_SAFE_INTEGER : e.capacity - confirmed;
    if (free <= 0) return [];
    const next = await tx
      .select()
      .from(eventRegistrations)
      .where(
        and(
          eq(eventRegistrations.eventId, e.id),
          eq(eventRegistrations.status, 'waitlisted'),
        ),
      )
      .orderBy(asc(eventRegistrations.createdAt))
      .limit(Math.min(free, 1000));
    if (!next.length) return [];
    return tx
      .update(eventRegistrations)
      .set({ status: 'confirmed', confirmedAt: new Date() })
      .where(
        inArray(
          eventRegistrations.id,
          next.map((r) => r.id),
        ),
      )
      .returning();
  }

  /** Email tickets (or waiting-list notices); never throws. */
  async sendTicket(
    r: Registration,
    e: EventRow,
    promoted = false,
    interviews?: BookingBrief[],
  ) {
    const link = this.link(r.ticketCode);
    const recruitment = isRecruitment(e);
    const bookingLink = recruitment
      ? this.bookingLink(r.ticketCode)
      : undefined;
    if (r.status === 'confirmed') {
      // A ticket sent again later (not at registration) must still show the
      // interview the candidate has, not "not booked yet".
      const booked = !recruitment
        ? undefined
        : (interviews ??
          (await this.interviews.ofRegistrations([r.id])).get(r.id));
      await this.mail.send(
        ticketEmail(r, e, link, await qrPng(link), promoted, {
          interviews: booked,
          bookingLink,
        }),
      );
    } else if (r.status === 'waitlisted') {
      await this.mail.send(
        waitlistedEmail(
          r,
          e,
          link,
          (await this.position(r)) ?? 1,
          bookingLink ? { bookingLink } : undefined,
        ),
      );
    }
  }

  // ---------- Public ----------

  async register(eventId: string, input: RegisterInput) {
    const email = input.email.trim().toLowerCase();
    const now = new Date();
    let existing: Registration | undefined;
    let created: Registration | undefined;
    let event!: EventRow;
    let result: { booked: BookingBrief[]; lost: LostPick[] } | undefined;
    // Read before the transaction (one PGlite connection: see InterviewsService).
    const plan = await this.interviews.plan(await this.events.row(eventId));
    const picks = input.interviews ?? [];
    if (plan && picks.length > 1) {
      throw new BadRequestException(
        'You can apply to one committee only. Pick one committee and a time.',
      );
    }
    try {
      await this.db.transaction(async (tx) => {
        event = await this.lockEvent(tx, eventId);
        if (!event.published) throw new NotFoundException('Event not found.');
        [existing] = await tx
          .select()
          .from(eventRegistrations)
          .where(
            and(
              eq(eventRegistrations.eventId, eventId),
              eq(eventRegistrations.email, email),
              ne(eventRegistrations.status, 'cancelled'),
            ),
          );
        if (existing) return;
        const answers = validateAnswers(event.form, input.answers);
        const confirmed = await this.confirmedCount(tx, eventId);
        const state = registrationState(
          event,
          { ...NO_COUNTS, confirmed },
          now,
        );
        if (state === 'closed') {
          throw new BadRequestException(
            'Registration for this event is closed.',
          );
        }
        const status = state === 'open' ? 'confirmed' : 'waitlisted';
        if (plan && status === 'confirmed' && picks.length === 0) {
          throw new BadRequestException(
            'Pick at least one committee and a time.',
          );
        }
        [created] = await tx
          .insert(eventRegistrations)
          .values({
            eventId,
            name: input.name,
            email,
            answers,
            status,
            ticketCode: newTicketCode(),
            confirmedAt: status === 'confirmed' ? now : null,
          })
          .returning();
        if (plan && status === 'confirmed') {
          result = await this.interviews.bookPicks(
            tx,
            plan,
            created,
            picks,
            input.holdToken,
            now,
          );
        } else if (plan) {
          await this.interviews.releaseToken(tx, eventId, input.holdToken);
        }
      });
    } catch (err) {
      throw uniqueViolation(err, DUPLICATE);
    }
    if (existing) {
      // Anyone can type someone else's email here, so the re-send is limited:
      // it can't be used to flood that person's inbox.
      const asked = await this.limits.hit(
        `ticket-resend:${existing.id}`,
        RESEND_EVERY_MS,
      );
      if (asked.hits > 1) throw new ConflictException(DUPLICATE_QUIET);
      await this.sendTicket(existing, event);
      throw new ConflictException(DUPLICATE);
    }
    await this.sendTicket(created!, event, false, result?.booked);
    return {
      ticketCode: created!.ticketCode,
      status: created!.status,
      ...(result ? { interviews: result } : {}),
    };
  }

  private async byCode(code: string) {
    const [r] = await this.db
      .select()
      .from(eventRegistrations)
      .where(eq(eventRegistrations.ticketCode, code));
    if (!r) throw new NotFoundException('Ticket not found.');
    return r;
  }

  async ticket(code: string) {
    const r = await this.byCode(code);
    const e = await this.events.row(r.eventId);
    const counts = (await this.events.counts([e.id])).get(e.id) ?? NO_COUNTS;
    return {
      status: r.status,
      position: await this.position(r),
      name: r.name,
      qr:
        r.status === 'confirmed'
          ? await qrDataUrl(this.link(r.ticketCode))
          : null,
      checkedInAt: r.checkedInAt,
      // A ticket holder still sees the cover if the event was unpublished.
      event: await this.events.withCoverPass(
        e,
        toPublic(e, counts, new Date()),
      ),
    };
  }

  /** Cancel a registration and give freed seats to the waiting list. */
  private async cancelRegistration(r: Registration, mustBeUpcoming: boolean) {
    let promoted: Registration[] = [];
    let removed: BookingBrief[] = [];
    let event!: EventRow;
    await this.db.transaction(async (tx) => {
      event = await this.lockEvent(tx, r.eventId);
      if (mustBeUpcoming && phase(event, new Date()) !== 'upcoming') {
        throw new BadRequestException(
          "This event has already started, so the registration can't be cancelled.",
        );
      }
      const [current] = await tx
        .select()
        .from(eventRegistrations)
        .where(eq(eventRegistrations.id, r.id));
      if (current.status === 'cancelled') return;
      await tx
        .update(eventRegistrations)
        .set({ status: 'cancelled', cancelledAt: new Date() })
        .where(eq(eventRegistrations.id, r.id));
      removed = await this.interviews.deleteForRegistration(tx, r.id);
      // Freed seats go to the waiting list only while the event is still
      // ahead: nobody wants "a seat opened up" for an event that's over.
      if (
        current.status === 'confirmed' &&
        !event.cancelledAt &&
        phase(event, new Date()) === 'upcoming'
      ) {
        promoted = await this.promoteWaitlist(tx, event);
      }
    });
    for (const p of promoted) await this.sendTicket(p, event, true);
    return { event, removed };
  }

  async cancelByTicket(code: string) {
    const r = await this.byCode(code);
    const before = r.status;
    const { event, removed } = await this.cancelRegistration(r, true);
    // Recruitment candidates get a record of what was cancelled.
    if (before !== 'cancelled' && isRecruitment(event)) {
      await this.mail.send(selfCancelledEmail(r, event, removed));
    }
    return { status: 'cancelled' as const };
  }

  /** Board cancels someone: they're told, the next person moves in. */
  async cancelByBoard(registrationId: string) {
    const [r] = await this.db
      .select()
      .from(eventRegistrations)
      .where(eq(eventRegistrations.id, registrationId));
    if (!r) throw new NotFoundException('Registration not found.');
    if (r.status === 'cancelled') return;
    const { event, removed } = await this.cancelRegistration(r, false);
    await this.mail.send(registrationCancelledEmail(r, event, removed));
  }

  // ---------- Event changes that affect registrants ----------

  private async active(eventId: string) {
    return this.db
      .select()
      .from(eventRegistrations)
      .where(
        and(
          eq(eventRegistrations.eventId, eventId),
          ne(eventRegistrations.status, 'cancelled'),
        ),
      );
  }

  async updateEvent(id: string, dto: UpdateEventDto) {
    const e = await this.events.row(id);
    const active = await this.active(id);
    const confirmed = active.filter((r) => r.status === 'confirmed').length;
    if (
      dto.capacity !== undefined &&
      dto.capacity !== null &&
      dto.capacity < confirmed
    ) {
      throw new BadRequestException(
        `Capacity can't be lower than the ${confirmed} people already confirmed.`,
      );
    }
    if (dto.published === false && e.published && active.length > 0) {
      throw new BadRequestException(
        'People are registered: cancel the event instead of unpublishing it.',
      );
    }
    const { before, after } = await this.events.applyUpdate(id, dto);

    const timeChanged =
      before.startsAt.getTime() !== after.startsAt.getTime() ||
      (before.endsAt?.getTime() ?? null) !== (after.endsAt?.getTime() ?? null);
    // A new day needs a new reminder; a new end time (or hour) does not.
    if (cairoDate(before.startsAt) !== cairoDate(after.startsAt)) {
      await this.db
        .update(eventRegistrations)
        .set({ reminderSentAt: null })
        .where(eq(eventRegistrations.eventId, id));
    }
    if (
      dto.notifyChanges &&
      (timeChanged ||
        before.venue !== after.venue ||
        before.venueMapUrl !== after.venueMapUrl)
    ) {
      // Recruitment: candidates are told their interview time, not the
      // event's start.
      const booked = isRecruitment(after)
        ? await this.interviews.ofRegistrations(active.map((r) => r.id))
        : null;
      await eachLimited(active, MAIL_CONCURRENCY, async (r) => {
        await this.mail.send(
          eventChangedEmail(
            r,
            after,
            this.link(r.ticketCode),
            booked
              ? {
                  interviews: booked.get(r.id),
                  bookingLink: this.bookingLink(r.ticketCode),
                  waitlisted: r.status === 'waitlisted',
                }
              : undefined,
          ),
        );
      });
    }

    if (
      dto.capacity !== undefined &&
      !after.cancelledAt &&
      phase(after, new Date()) === 'upcoming'
    ) {
      let promoted: Registration[] = [];
      await this.db.transaction(async (tx) => {
        promoted = await this.promoteWaitlist(tx, await this.lockEvent(tx, id));
      });
      for (const p of promoted) await this.sendTicket(p, after, true);
    }
  }

  /**
   * Cancel the event and tell everyone registered. Each person is marked once
   * told, so pressing "Cancel event" again (or the daily run) finishes any
   * emails that failed or ran out of time, without repeating anyone.
   */
  /**
   * Replace the event's form. A question's type is locked once anyone has
   * answered it; deleted questions with answers keep their title for the CSV.
   */
  async saveForm(eventId: string, input: unknown): Promise<Question[]> {
    const form = parseForm(input);
    return this.db.transaction(async (tx) => {
      const e = await this.lockEvent(tx, eventId);
      const answered = new Set(
        await this.events.answeredQuestionIds(eventId, tx),
      );
      const before = new Map(e.form.map((q) => [q.id, q]));
      for (const q of form) {
        const old = before.get(q.id);
        if (old && old.type !== q.type && answered.has(q.id)) {
          throw new ConflictException(
            `You can't change the type of "${old.title}" because people already answered it.`,
          );
        }
      }
      const live = new Set(form.map((q) => q.id));
      const removed = { ...e.removedQuestions };
      for (const id of live) delete removed[id];
      for (const old of e.form) {
        if (!live.has(old.id) && answered.has(old.id))
          removed[old.id] = old.title;
      }
      await tx
        .update(events)
        .set({ form, removedQuestions: removed, updatedAt: new Date() })
        .where(eq(events.id, eventId));
      return form;
    });
  }

  async cancelEvent(id: string) {
    const e = await this.events.row(id);
    if (!e.cancelledAt) {
      await this.db
        .update(events)
        .set({
          cancelledAt: new Date(),
          registrationOpen: false,
          updatedAt: new Date(),
        })
        .where(eq(events.id, id));
    }
    const removed = await this.db.transaction((tx) =>
      this.interviews.deleteForEvent(tx, id),
    );
    await this.sendCancelNotices(e, Infinity, removed);
  }

  private async sendCancelNotices(
    e: EventRow,
    deadline = Infinity,
    interviews = new Map<string, BookingBrief[]>(),
  ) {
    const pending = await this.db
      .select()
      .from(eventRegistrations)
      .where(
        and(
          eq(eventRegistrations.eventId, e.id),
          ne(eventRegistrations.status, 'cancelled'),
          isNull(eventRegistrations.cancelNoticeSentAt),
        ),
      );
    let sent = 0;
    let failed = 0;
    let remaining = 0;
    await eachLimited(pending, MAIL_CONCURRENCY, async (r) => {
      if (Date.now() > deadline) {
        remaining++;
        return;
      }
      if (
        !(await this.mail.send(
          eventCancelledEmail(r, e, interviews.get(r.id), isRecruitment(e)),
        ))
      ) {
        failed++;
        return;
      }
      await this.db
        .update(eventRegistrations)
        .set({ cancelNoticeSentAt: new Date() })
        .where(eq(eventRegistrations.id, r.id));
      sent++;
    });
    return { sent, failed, remaining };
  }

  async deleteEvent(id: string) {
    await this.events.row(id);
    const [r] = await this.db
      .select({ n: count() })
      .from(eventRegistrations)
      .where(eq(eventRegistrations.eventId, id));
    if (Number(r.n) > 0) {
      throw new ConflictException(
        'People are registered: cancel the event instead.',
      );
    }
    await this.db.delete(events).where(eq(events.id, id));
  }

  // ---------- Board: registrations, CSV, check-in ----------

  /** Ticket links can cancel a registration, so only managers get them. */
  async boardList(eventId: string, canManage: boolean) {
    const event = await this.events.adminEvent(eventId);
    const rows = await this.db
      .select()
      .from(eventRegistrations)
      .where(eq(eventRegistrations.eventId, eventId))
      .orderBy(asc(eventRegistrations.createdAt));
    const row = await this.events.row(eventId);
    // Registrants who already have an account (active or not) can't be
    // invited again. Both emails are stored lower-case.
    const emails = [...new Set(rows.map((r) => r.email))];
    const members = new Set(
      emails.length
        ? (
            await this.db
              .select({ email: users.email })
              .from(users)
              .where(inArray(users.email, emails))
          ).map((u) => u.email)
        : [],
    );
    const booked = await this.interviews.ofRegistrations(rows.map((r) => r.id));
    let waiting = 0;
    return {
      event,
      // Answers are personal data: only for people who manage events.
      form: canManage ? row.form : [],
      removedQuestions: canManage ? removedList(row) : [],
      registrations: rows.map((r) => ({
        id: r.id,
        name: r.name,
        email: r.email,
        status: r.status,
        position: r.status === 'waitlisted' ? ++waiting : null,
        ticketUrl: canManage ? this.link(r.ticketCode) : undefined,
        answers: canManage ? r.answers : undefined,
        createdAt: r.createdAt,
        checkedInAt: r.checkedInAt,
        hasAccount: members.has(r.email),
        interviews: booked.get(r.id) ?? [],
      })),
    };
  }

  /** CSV for Excel: UTF-8 with BOM so Arabic names display correctly. */
  async csv(eventId: string) {
    const e = await this.events.row(eventId);
    const rows = await this.db
      .select()
      .from(eventRegistrations)
      .where(eq(eventRegistrations.eventId, eventId))
      .orderBy(asc(eventRegistrations.createdAt));
    const recruitment = isRecruitment(e);
    const booked = recruitment
      ? await this.interviews.ofRegistrations(rows.map((r) => r.id))
      : new Map<string, BookingBrief[]>();
    const cell = (raw: string) => {
      // Anyone can register, so never let a value start a spreadsheet
      // formula (=, +, -, @, tab, CR): Excel shows it as plain text instead.
      const v = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    };
    const columns = [
      ...e.form.map((q) => ({ id: q.id, title: q.title })),
      ...removedList(e).map((q) => ({
        id: q.id,
        title: `${q.title} (removed)`,
      })),
    ];
    const answer = (v: string | string[] | undefined) =>
      Array.isArray(v) ? v.join('; ') : (v ?? '');
    const trackCell = (list: BookingBrief[]) =>
      list.map((i) => i.committee).join('; ');
    const interviewCell = (list: BookingBrief[]) => {
      if (list.length === 0) return '';
      if (list.length === 1) return cairoDateTime(new Date(list[0].startsAt));
      return list
        .map((i) => `${i.committee} (${cairoDateTime(new Date(i.startsAt))})`)
        .join('; ');
    };
    const lines = [
      [
        'Name',
        'Email',
        ...columns.map((c) => c.title),
        ...(recruitment ? ['Track', 'Interview'] : []),
        'Status',
        'Registered at',
        'Checked in at',
      ]
        .map(cell)
        .join(','),
      ...rows.map((r) => {
        const list = booked.get(r.id) ?? [];
        return [
          r.name,
          r.email,
          ...columns.map((c) => answer(r.answers[c.id])),
          ...(recruitment ? [trackCell(list), interviewCell(list)] : []),
          r.checkedInAt ? 'checked in' : r.status,
          cairoDateTime(r.createdAt),
          r.checkedInAt ? cairoDateTime(r.checkedInAt) : '',
        ]
          .map(cell)
          .join(',');
      }),
    ];
    const slug =
      e.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'event';
    return {
      filename: `${slug}-registrations.csv`,
      body: '\uFEFF' + lines.join('\r\n') + '\r\n',
    };
  }

  /** Board moves someone in from the waiting list (even past capacity). */
  async promote(registrationId: string) {
    const [r] = await this.db
      .select()
      .from(eventRegistrations)
      .where(eq(eventRegistrations.id, registrationId));
    if (!r) throw new NotFoundException('Registration not found.');
    if (r.status !== 'waitlisted') {
      throw new BadRequestException(
        'Only people on the waiting list can be moved in.',
      );
    }
    const event = await this.events.row(r.eventId);
    if (event.cancelledAt || phase(event, new Date()) === 'past') {
      throw new BadRequestException(
        'This event is cancelled or over, so nobody can be moved in.',
      );
    }
    const [updated] = await this.db
      .update(eventRegistrations)
      .set({ status: 'confirmed', confirmedAt: new Date() })
      .where(eq(eventRegistrations.id, r.id))
      .returning();
    await this.sendTicket(updated, event, true);
  }

  private async checkinCounts(eventId: string) {
    const c = (await this.events.counts([eventId])).get(eventId) ?? NO_COUNTS;
    return { checkedIn: c.checkedIn, confirmed: c.confirmed };
  }

  /** A scan result, plus the candidate's interviews for this event. */
  private async checkinRow(eventId: string, r: Registration | undefined) {
    const result = await this.checkinResult(eventId, r);
    if (!r || r.eventId !== eventId) return result;
    const interviews =
      (await this.interviews.ofRegistrations([r.id])).get(r.id) ?? [];
    return { ...result, interviews };
  }

  private async checkinResult(eventId: string, r: Registration | undefined) {
    const brief = (x: Registration) => ({
      id: x.id,
      name: x.name,
      status: x.status,
      checkedInAt: x.checkedInAt,
    });
    if (!r)
      return {
        result: 'invalid' as const,
        ...(await this.checkinCounts(eventId)),
      };
    if (r.eventId !== eventId) {
      return {
        result: 'wrong_event' as const,
        registration: brief(r),
        ...(await this.checkinCounts(eventId)),
      };
    }
    if (r.status !== 'confirmed') {
      return {
        result: r.status,
        registration: brief(r),
        ...(await this.checkinCounts(eventId)),
      };
    }
    // Only the first scan wins, even if two volunteers scan at once.
    const [done] = await this.db
      .update(eventRegistrations)
      .set({ checkedInAt: new Date() })
      .where(
        and(
          eq(eventRegistrations.id, r.id),
          isNull(eventRegistrations.checkedInAt),
        ),
      )
      .returning();
    if (!done) {
      const [now] = await this.db
        .select()
        .from(eventRegistrations)
        .where(eq(eventRegistrations.id, r.id));
      return {
        result: 'already' as const,
        registration: brief(now),
        ...(await this.checkinCounts(eventId)),
      };
    }
    await this.points.awardAttendance(eventId, done.email);
    return {
      result: 'checked_in' as const,
      registration: brief(done),
      ...(await this.checkinCounts(eventId)),
    };
  }

  async checkinByCode(eventId: string, input: string) {
    await this.events.row(eventId);
    const [r] = await this.db
      .select()
      .from(eventRegistrations)
      .where(eq(eventRegistrations.ticketCode, codeFrom(input)));
    return this.checkinRow(eventId, r);
  }

  async checkinById(registrationId: string) {
    const [r] = await this.db
      .select()
      .from(eventRegistrations)
      .where(eq(eventRegistrations.id, registrationId));
    if (!r) throw new NotFoundException('Registration not found.');
    return this.checkinRow(r.eventId, r);
  }

  // ---------- Reminders (daily cron) ----------

  /**
   * Email confirmed people about events starting tomorrow (Cairo), once each.
   * Stops before `budgetMs` so the serverless function never times out; the
   * second daily run picks up anything left.
   */
  async sendReminders(now = new Date(), budgetMs = 40_000) {
    const startedAt = Date.now();
    const soon = await this.db
      .select()
      .from(events)
      .where(
        and(
          eq(events.published, true),
          isNull(events.cancelledAt),
          gt(events.startsAt, now),
          lt(events.startsAt, new Date(now.getTime() + 3 * 24 * 3600 * 1000)),
        ),
      );
    const scheduled = new Set(
      (
        await this.db
          .select({ eventId: interviewSchedules.eventId })
          .from(interviewSchedules)
      ).map((s) => s.eventId),
    );
    // Recruitment events with interviews get the interview reminder instead.
    const due = soon.filter(
      (e) =>
        startsTomorrowInCairo(e.startsAt, now) &&
        !(isRecruitment(e) && scheduled.has(e.id)),
    );
    const deadline = startedAt + budgetMs;
    let sent = 0;
    let failed = 0;
    let remaining = 0;
    for (const e of due) {
      const people = await this.db
        .select()
        .from(eventRegistrations)
        .where(
          and(
            eq(eventRegistrations.eventId, e.id),
            eq(eventRegistrations.status, 'confirmed'),
            isNull(eventRegistrations.reminderSentAt),
          ),
        )
        .orderBy(asc(eventRegistrations.createdAt));
      await eachLimited(people, MAIL_CONCURRENCY, async (r) => {
        if (Date.now() > deadline) {
          remaining++;
          return;
        }
        const link = this.link(r.ticketCode);
        const ok = await this.mail.send(
          reminderEmail(r, e, link, await qrPng(link)),
        );
        if (!ok) {
          failed++;
          return;
        }
        await this.db
          .update(eventRegistrations)
          .set({ reminderSentAt: new Date() })
          .where(eq(eventRegistrations.id, r.id));
        sent++;
      });
    }

    const iv = await this.sendInterviewReminders(now, deadline);
    sent += iv.sent;
    failed += iv.failed;
    remaining += iv.remaining;
    await this.interviews.deleteExpiredHolds(now);

    // Finish cancellation emails that didn't all go out when the board
    // cancelled (failed sends or a request that ran out of time).
    const cancelled = await this.db
      .select()
      .from(events)
      .where(
        and(
          gt(events.startsAt, new Date(now.getTime() - 24 * 3600 * 1000)),
          inArray(
            events.id,
            this.db
              .select({ id: eventRegistrations.eventId })
              .from(eventRegistrations)
              .where(
                and(
                  ne(eventRegistrations.status, 'cancelled'),
                  isNull(eventRegistrations.cancelNoticeSentAt),
                ),
              ),
          ),
        ),
      );
    for (const e of cancelled.filter((x) => x.cancelledAt)) {
      const r = await this.sendCancelNotices(e, deadline);
      sent += r.sent;
      failed += r.failed;
      remaining += r.remaining;
    }
    return { sent, failed, remaining };
  }

  /**
   * Interview emails from the daily cron: the day before each interview day,
   * one reminder per candidate; two days before the first interview day, one
   * nudge to confirmed candidates who haven't booked.
   */
  private async sendInterviewReminders(now: Date, deadline: number) {
    let sent = 0;
    let failed = 0;
    let remaining = 0;
    const tomorrow = cairoDayPlus(now, 1);
    const inTwo = cairoDayPlus(now, 2);
    const rows = await this.db
      .select({ s: interviewSchedules, e: events })
      .from(interviewSchedules)
      .innerJoin(events, eq(events.id, interviewSchedules.eventId));
    for (const { s, e } of rows) {
      if (!e.published || e.cancelledAt || !isRecruitment(e)) continue;
      const regs = await this.db
        .select()
        .from(eventRegistrations)
        .where(
          and(
            eq(eventRegistrations.eventId, e.id),
            eq(eventRegistrations.status, 'confirmed'),
          ),
        );
      const booked = await this.interviews.ofRegistrations(
        regs.map((r) => r.id),
      );
      // Day-before reminders.
      if (s.days.includes(tomorrow)) {
        const pending = await this.db
          .select()
          .from(interviewBookings)
          .where(
            and(
              eq(interviewBookings.eventId, e.id),
              isNull(interviewBookings.reminderSentAt),
            ),
          );
        const due = new Set(
          pending
            .filter((b) => cairoDate(b.startsAt) === tomorrow)
            .map((b) => b.registrationId),
        );
        await eachLimited(
          regs.filter((r) => due.has(r.id)),
          MAIL_CONCURRENCY,
          async (r) => {
            if (Date.now() > deadline) {
              remaining++;
              return;
            }
            const items = (booked.get(r.id) ?? []).filter(
              (b) => cairoDate(new Date(b.startsAt)) === tomorrow,
            );
            const link = this.link(r.ticketCode);
            const ok = await this.mail.send(
              interviewReminderEmail(
                r,
                e,
                items,
                this.bookingLink(r.ticketCode),
                await qrPng(link),
              ),
            );
            if (!ok) {
              failed++;
              return;
            }
            const ids = pending
              .filter(
                (b) =>
                  b.registrationId === r.id &&
                  cairoDate(b.startsAt) === tomorrow,
              )
              .map((b) => b.id);
            await this.db
              .update(interviewBookings)
              .set({ reminderSentAt: new Date() })
              .where(inArray(interviewBookings.id, ids));
            sent++;
          },
        );
      }
      // "You haven't booked yet", once.
      if (s.open && s.days[0] === inTwo) {
        const idle = regs.filter(
          (r) => !booked.has(r.id) && !r.interviewNudgeSentAt,
        );
        await eachLimited(idle, MAIL_CONCURRENCY, async (r) => {
          if (Date.now() > deadline) {
            remaining++;
            return;
          }
          const ok = await this.mail.send(
            notBookedEmail(r, e, this.bookingLink(r.ticketCode)),
          );
          if (!ok) {
            failed++;
            return;
          }
          await this.db
            .update(eventRegistrations)
            .set({ interviewNudgeSentAt: new Date() })
            .where(eq(eventRegistrations.id, r.id));
          sent++;
        });
      }
    }
    return { sent, failed, remaining };
  }
}

/** The Cairo calendar day `n` days after `now`'s, as YYYY-MM-DD. */
function cairoDayPlus(now: Date, n: number): string {
  const [y, m, d] = cairoDate(now).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
