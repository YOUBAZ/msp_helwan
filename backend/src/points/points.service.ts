import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNull,
  max,
  ne,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { type CurrentUser, hasAll } from '../access/current-user';
import { uniqueViolation } from '../access/roles.service';
import { DB, type Database } from '../db/database';
import { moveInOrder } from '../db/reorder';
import {
  events,
  pointAwards,
  pointCategories,
  seasons,
  users,
} from '../db/schema';
import type { AwardDto, CategoryDto, UpdateCategoryDto } from './dto';
import { rank } from './ranking';

type SeasonRow = typeof seasons.$inferSelect;

export const ATTENDANCE = 'event_attendance';

const avatarUrl = (u: { id: string; avatarVersion: number }) =>
  u.avatarVersion > 0 ? `/users/${u.id}/avatar?v=${u.avatarVersion}` : null;

const seasonOut = (s: SeasonRow) => ({
  number: s.number,
  name: s.name,
  status: s.status,
});

@Injectable()
export class PointsService {
  private readonly log = new Logger('Points');

  constructor(@Inject(DB) private readonly db: Database) {}

  // ---------- Seasons ----------

  /** Non-draft seasons, newest first; the current one is the default. */
  async seasons() {
    const rows = await this.db
      .select()
      .from(seasons)
      .where(ne(seasons.status, 'draft'))
      .orderBy(desc(seasons.number));
    const current = rows.find((s) => s.status === 'current') ?? rows[0];
    return {
      seasons: rows.map(seasonOut),
      defaultNumber: current?.number ?? null,
    };
  }

  private async season(number?: number): Promise<SeasonRow> {
    if (number === undefined) {
      const { defaultNumber } = await this.seasons();
      if (defaultNumber === null)
        throw new NotFoundException('No seasons yet.');
      number = defaultNumber;
    }
    const [s] = await this.db
      .select()
      .from(seasons)
      .where(and(eq(seasons.number, number), ne(seasons.status, 'draft')));
    if (!s) throw new NotFoundException('Season not found.');
    return s;
  }

  private async currentSeason(): Promise<SeasonRow | undefined> {
    const [s] = await this.db
      .select()
      .from(seasons)
      .where(eq(seasons.status, 'current'));
    return s;
  }

  // ---------- Leaderboard ----------

  private async ranked(seasonId: string) {
    const rows = await this.db
      .select({
        userId: users.id,
        name: users.name,
        avatarVersion: users.avatarVersion,
        points: sql<number>`coalesce(sum(${pointAwards.points}), 0)::int`,
      })
      .from(users)
      .leftJoin(
        pointAwards,
        and(
          eq(pointAwards.userId, users.id),
          eq(pointAwards.seasonId, seasonId),
          isNull(pointAwards.revokedAt),
        ),
      )
      .where(eq(users.status, 'active'))
      .groupBy(users.id);
    return rank(
      rows.map((r) => ({
        userId: r.userId,
        name: r.name,
        avatarUrl: avatarUrl({ id: r.userId, avatarVersion: r.avatarVersion }),
        points: Number(r.points),
      })),
    );
  }

  async leaderboard(number?: number) {
    const s = await this.season(number);
    return { season: seasonOut(s), rows: await this.ranked(s.id) };
  }

  /** My total, rank and history for a season (revoked awards hidden). */
  async mine(me: CurrentUser, number?: number) {
    const s = await this.season(number);
    const row = (await this.ranked(s.id)).find((r) => r.userId === me.id);
    const history = (await this.list(s.id, me.id)).filter((a) => !a.revokedAt);
    return {
      season: seasonOut(s),
      total: row?.points ?? 0,
      rank: row?.rank ?? null,
      history: history.map((a) => ({
        id: a.id,
        createdAt: a.createdAt,
        category: a.category,
        reason: a.reason,
        points: a.points,
        source: a.source,
        awardedBy: a.awardedBy,
      })),
    };
  }

  // ---------- Awards ----------

  private async list(seasonId: string, userId?: string) {
    const to = alias(users, 'recipient');
    const giver = alias(users, 'giver');
    const revoker = alias(users, 'revoker');
    const rows = await this.db
      .select({
        a: pointAwards,
        to: { id: to.id, name: to.name },
        giver: giver.name,
        revoker: revoker.name,
        category: pointCategories.name,
      })
      .from(pointAwards)
      .innerJoin(to, eq(to.id, pointAwards.userId))
      .leftJoin(giver, eq(giver.id, pointAwards.awardedBy))
      .leftJoin(revoker, eq(revoker.id, pointAwards.revokedBy))
      .leftJoin(pointCategories, eq(pointCategories.id, pointAwards.categoryId))
      .where(
        and(
          eq(pointAwards.seasonId, seasonId),
          userId ? eq(pointAwards.userId, userId) : undefined,
        ),
      )
      .orderBy(desc(pointAwards.createdAt), desc(pointAwards.id));
    return rows.map(({ a, ...r }) => ({
      id: a.id,
      user: r.to,
      points: a.points,
      reason: a.reason,
      category: r.category,
      source: a.source,
      eventId: a.eventId,
      /** null = automatic */
      awardedBy: a.awardedBy ? { id: a.awardedBy, name: r.giver } : null,
      createdAt: a.createdAt,
      revokedAt: a.revokedAt,
      revokedBy: r.revoker,
      revokeReason: a.revokeReason,
    }));
  }

  async awards(number?: number, userId?: string) {
    const s = await this.season(number);
    return { season: seasonOut(s), awards: await this.list(s.id, userId) };
  }

  /** Active accounts, for the "Give points" picker. */
  people() {
    return this.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        avatarVersion: users.avatarVersion,
      })
      .from(users)
      .where(eq(users.status, 'active'))
      .orderBy(asc(users.name))
      .then((rows) =>
        rows.map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          avatarUrl: avatarUrl(u),
        })),
      );
  }

  async award(me: CurrentUser, dto: AwardDto) {
    const s = await this.currentSeason();
    if (!s) {
      throw new BadRequestException(
        'There is no current season yet. Publish one under Team Hierarchy first.',
      );
    }
    if (dto.userIds.includes(me.id)) {
      throw new ForbiddenException("You can't give points to yourself.");
    }
    const found = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.id, dto.userIds), eq(users.status, 'active')));
    if (found.length !== dto.userIds.length) {
      throw new BadRequestException(
        "Some of the chosen people don't have an active account.",
      );
    }
    if (dto.categoryId) {
      const [c] = await this.db
        .select()
        .from(pointCategories)
        .where(eq(pointCategories.id, dto.categoryId));
      if (!c || !c.active) {
        throw new BadRequestException('Choose an active category.');
      }
    }
    // One statement: all rows are saved, or none.
    const created = await this.db
      .insert(pointAwards)
      .values(
        dto.userIds.map((userId) => ({
          seasonId: s.id,
          userId,
          categoryId: dto.categoryId ?? null,
          points: dto.points,
          reason: dto.reason,
          source: 'manual' as const,
          awardedBy: me.id,
        })),
      )
      .returning({ id: pointAwards.id });
    return { created: created.length };
  }

  async revoke(me: CurrentUser, id: string, reason: string) {
    const [a] = await this.db
      .select({ award: pointAwards, status: seasons.status })
      .from(pointAwards)
      .innerJoin(seasons, eq(seasons.id, pointAwards.seasonId))
      .where(eq(pointAwards.id, id));
    if (!a) throw new NotFoundException('Award not found.');
    const mayRevoke =
      hasAll(me, ['points.manage']) ||
      (hasAll(me, ['points.award']) && a.award.awardedBy === me.id);
    if (!mayRevoke) {
      throw new ForbiddenException('You can only revoke points you gave.');
    }
    if (a.status !== 'current') {
      throw new BadRequestException(
        "Points from past seasons can't be changed.",
      );
    }
    const [done] = await this.db
      .update(pointAwards)
      .set({ revokedAt: new Date(), revokedBy: me.id, revokeReason: reason })
      .where(and(eq(pointAwards.id, id), isNull(pointAwards.revokedAt)))
      .returning({ id: pointAwards.id });
    if (!done)
      throw new ConflictException('These points were already revoked.');
  }

  /**
   * Automatic attendance points after a first check-in. Never throws: a
   * points problem must not break check-in at the door.
   */
  async awardAttendance(eventId: string, email: string) {
    try {
      const [event] = await this.db
        .select({ id: events.id, title: events.title })
        .from(events)
        .where(eq(events.id, eventId));
      if (!event) return;
      const [c] = await this.db
        .select()
        .from(pointCategories)
        .where(eq(pointCategories.systemKey, ATTENDANCE));
      if (!c || !c.active || c.defaultPoints === 0) return;
      const s = await this.currentSeason();
      if (!s) return;
      const [u] = await this.db
        .select({ id: users.id })
        .from(users)
        .where(
          and(eq(users.email, email.toLowerCase()), eq(users.status, 'active')),
        );
      if (!u) return;
      await this.db
        .insert(pointAwards)
        .values({
          seasonId: s.id,
          userId: u.id,
          categoryId: c.id,
          points: c.defaultPoints,
          reason: `Attended ${event.title}`.slice(0, 300),
          source: 'event',
          eventId: event.id,
        })
        .onConflictDoNothing();
    } catch (err) {
      this.log.error(`Attendance points failed for event ${eventId}`, err);
    }
  }

  // ---------- Categories ----------

  categories() {
    return this.db
      .select()
      .from(pointCategories)
      .orderBy(asc(pointCategories.sortOrder), asc(pointCategories.createdAt));
  }

  private async category(id: string) {
    const [c] = await this.db
      .select()
      .from(pointCategories)
      .where(eq(pointCategories.id, id));
    if (!c) throw new NotFoundException('Category not found.');
    return c;
  }

  private readonly duplicate = 'A category with this name already exists.';

  async createCategory(dto: CategoryDto) {
    const [{ last }] = await this.db
      .select({ last: max(pointCategories.sortOrder) })
      .from(pointCategories);
    try {
      const [c] = await this.db
        .insert(pointCategories)
        .values({
          name: dto.name,
          defaultPoints: dto.defaultPoints,
          active: dto.active ?? true,
          sortOrder: (last ?? -1) + 1,
        })
        .returning();
      return c;
    } catch (err) {
      throw uniqueViolation(err, this.duplicate);
    }
  }

  async updateCategory(id: string, dto: UpdateCategoryDto) {
    await this.category(id);
    try {
      const [c] = await this.db
        .update(pointCategories)
        .set(dto)
        .where(eq(pointCategories.id, id))
        .returning();
      return c;
    } catch (err) {
      throw uniqueViolation(err, this.duplicate);
    }
  }

  async removeCategory(id: string) {
    const c = await this.category(id);
    if (c.systemKey) {
      throw new BadRequestException(
        'This category gives the automatic attendance points. Deactivate it instead.',
      );
    }
    const [{ n }] = await this.db
      .select({ n: count() })
      .from(pointAwards)
      .where(eq(pointAwards.categoryId, id));
    if (Number(n) > 0) {
      throw new ConflictException(
        'This category has been used. Deactivate it instead so past points keep their category.',
      );
    }
    await this.db.delete(pointCategories).where(eq(pointCategories.id, id));
  }

  async moveCategory(id: string, direction: 'up' | 'down') {
    await this.category(id);
    await moveInOrder(
      this.db,
      (tx) =>
        tx
          .select({
            id: pointCategories.id,
            sortOrder: pointCategories.sortOrder,
          })
          .from(pointCategories)
          .orderBy(
            asc(pointCategories.sortOrder),
            asc(pointCategories.createdAt),
          ),
      id,
      direction,
      (tx, rowId, sortOrder) =>
        tx
          .update(pointCategories)
          .set({ sortOrder })
          .where(eq(pointCategories.id, rowId)),
    );
    return this.categories();
  }
}
