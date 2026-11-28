import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, count, desc, eq, isNull } from 'drizzle-orm';
import {
  type Committee,
  CommitteesService,
} from '../../committees/committees.service';
import { DB, type Database } from '../../db/database';
import {
  events,
  interviewBlocks,
  interviewBookings,
  interviewSchedules,
  seasons,
} from '../../db/schema';
import type { ScheduleDto } from './dto';
import {
  daysWithinEvent,
  isRecruitment,
  type ScheduleRules,
  slotStarts,
} from './slots';

type EventRow = typeof events.$inferSelect;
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
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly committees: CommitteesService,
  ) {}

  // ---------- Lookups ----------

  async event(eventId: string): Promise<EventRow> {
    const [e] = await this.db
      .select()
      .from(events)
      .where(eq(events.id, eventId));
    if (!e) throw new NotFoundException('Event not found.');
    return e;
  }

  async scheduleRow(eventId: string): Promise<ScheduleRow | null> {
    const [s] = await this.db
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
}
