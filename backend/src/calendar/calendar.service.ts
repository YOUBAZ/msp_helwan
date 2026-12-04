import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm';
import { hasAll, type CurrentUser } from '../access/current-user';
import { eachLimited } from '../common/each-limited';
import { frontendUrl } from '../common/frontend-url';
import { DB, type Database } from '../db/database';
import { boardCalendarEvents, roles, userRoles, users } from '../db/schema';
import { MailService } from '../mail/mail.service';
import { calendarEventEmail } from '../mail/templates';
import type {
  CalendarAudience,
  CreateCalendarEventDto,
  UpdateCalendarEventDto,
} from './dto';

const AUDIENCE_LABELS: Record<CalendarAudience, string> = {
  high_board: 'High Board',
  board: 'Board',
  both: 'Board & High Board',
};

/**
 * Determine which event audiences `user` can see.
 * Returns `null` when the user holds neither of the two roles the calendar is
 * shared with (Board, High Board) nor the calendar.manage permission.
 */
export function allowedAudiencesFor(
  user: CurrentUser,
): CalendarAudience[] | null {
  if (user.isPresident || hasAll(user, ['calendar.manage'])) {
    return ['high_board', 'board', 'both'];
  }
  // By the marker on the role, never its name: names can be changed, and
  // anyone who manages roles could create one called "Board".
  const marks = new Set(user.roles.map((r) => r.calendarAudience));
  const isHighBoard = marks.has('high_board');
  const isBoard = marks.has('board');
  if (!isHighBoard && !isBoard) return null;

  const list: CalendarAudience[] = ['both'];
  if (isHighBoard) list.push('high_board');
  if (isBoard) list.push('board');
  return list;
}

@Injectable()
export class CalendarService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  private assertValidRange(startsAt: Date, endsAt: Date, allDay: boolean) {
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) {
      throw new BadRequestException('Invalid start or end date.');
    }
    if (allDay ? endsAt < startsAt : endsAt <= startsAt) {
      throw new BadRequestException('End time must be after start time.');
    }
  }

  async list(user: CurrentUser, from?: string, to?: string) {
    const audiences = allowedAudiencesFor(user);
    if (!audiences) {
      throw new ForbiddenException(
        'Board or High Board role is required to view this calendar.',
      );
    }

    const conditions = [inArray(boardCalendarEvents.audience, audiences)];
    if (from) {
      const fromDate = new Date(from);
      if (Number.isNaN(fromDate.getTime())) {
        throw new BadRequestException('Invalid "from" date.');
      }
      conditions.push(gte(boardCalendarEvents.endsAt, fromDate));
    }
    if (to) {
      const toDate = new Date(to);
      if (Number.isNaN(toDate.getTime())) {
        throw new BadRequestException('Invalid "to" date.');
      }
      conditions.push(lte(boardCalendarEvents.startsAt, toDate));
    }

    const rows = await this.db
      .select({
        id: boardCalendarEvents.id,
        title: boardCalendarEvents.title,
        description: boardCalendarEvents.description,
        audience: boardCalendarEvents.audience,
        category: boardCalendarEvents.category,
        color: boardCalendarEvents.color,
        location: boardCalendarEvents.location,
        allDay: boardCalendarEvents.allDay,
        startsAt: boardCalendarEvents.startsAt,
        endsAt: boardCalendarEvents.endsAt,
        createdBy: boardCalendarEvents.createdBy,
        creatorName: users.name,
        createdAt: boardCalendarEvents.createdAt,
        updatedAt: boardCalendarEvents.updatedAt,
      })
      .from(boardCalendarEvents)
      .leftJoin(users, eq(users.id, boardCalendarEvents.createdBy))
      .where(and(...conditions))
      .orderBy(asc(boardCalendarEvents.startsAt));

    return {
      canManage: hasAll(user, ['calendar.manage']),
      audiences,
      events: rows.map((r) => ({
        ...r,
        creatorName: r.creatorName ?? 'President',
      })),
    };
  }

  async create(actor: CurrentUser, dto: CreateCalendarEventDto) {
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    const allDay = dto.allDay ?? false;
    this.assertValidRange(startsAt, endsAt, allDay);

    const [created] = await this.db
      .insert(boardCalendarEvents)
      .values({
        title: dto.title.trim(),
        description: dto.description?.trim() ?? '',
        audience: dto.audience,
        category: dto.category ?? 'meeting',
        color: dto.color ?? 'blue',
        location: dto.location?.trim() ?? '',
        allDay,
        startsAt,
        endsAt,
        createdBy: actor.id,
      })
      .returning();

    void this.notifyAudience('created', created, actor.name);

    return { ...created, creatorName: actor.name };
  }

  async update(actor: CurrentUser, id: string, dto: UpdateCalendarEventDto) {
    const [existing] = await this.db
      .select()
      .from(boardCalendarEvents)
      .where(eq(boardCalendarEvents.id, id));
    if (!existing) throw new NotFoundException('Calendar event not found.');

    const startsAt = dto.startsAt ? new Date(dto.startsAt) : existing.startsAt;
    const endsAt = dto.endsAt ? new Date(dto.endsAt) : existing.endsAt;
    const allDay = dto.allDay ?? existing.allDay;
    this.assertValidRange(startsAt, endsAt, allDay);

    const [updated] = await this.db
      .update(boardCalendarEvents)
      .set({
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description.trim() }
          : {}),
        ...(dto.audience !== undefined ? { audience: dto.audience } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.color !== undefined ? { color: dto.color } : {}),
        ...(dto.location !== undefined
          ? { location: dto.location.trim() }
          : {}),
        ...(dto.allDay !== undefined ? { allDay: dto.allDay } : {}),
        startsAt,
        endsAt,
        updatedAt: new Date(),
      })
      .where(eq(boardCalendarEvents.id, id))
      .returning();

    void this.notifyAudience('updated', updated, actor.name);

    return updated;
  }

  async remove(id: string) {
    const [deleted] = await this.db
      .delete(boardCalendarEvents)
      .where(eq(boardCalendarEvents.id, id))
      .returning({ id: boardCalendarEvents.id });
    if (!deleted) throw new NotFoundException('Calendar event not found.');
    return { ok: true };
  }

  private formatWhen(startsAt: Date, endsAt: Date, allDay: boolean): string {
    if (allDay) {
      const opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium' };
      const s = startsAt.toLocaleDateString('en-GB', opts);
      const e = endsAt.toLocaleDateString('en-GB', opts);
      return s === e ? `${s} (All day)` : `${s} – ${e} (All day)`;
    }
    const opts: Intl.DateTimeFormatOptions = {
      dateStyle: 'medium',
      timeStyle: 'short',
    };
    return `${startsAt.toLocaleString('en-GB', opts)} – ${endsAt.toLocaleString('en-GB', opts)}`;
  }

  private async notifyAudience(
    action: 'created' | 'updated',
    ev: typeof boardCalendarEvents.$inferSelect,
    actorName: string,
  ) {
    if (!this.mail.enabled) return;

    const audience = ev.audience as CalendarAudience;
    const targets: ('high_board' | 'board')[] =
      audience === 'both' ? ['high_board', 'board'] : [audience];

    const rows = await this.db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
      })
      .from(users)
      .innerJoin(userRoles, eq(userRoles.userId, users.id))
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(
        and(
          eq(users.status, 'active'),
          inArray(roles.calendarAudience, targets),
        ),
      );

    // Deduplicate users who hold both High Board and Board roles.
    const unique = new Map<string, { email: string; name: string }>();
    for (const r of rows) {
      unique.set(r.id, { email: r.email, name: r.name });
    }
    if (unique.size === 0) return;

    const dashboardUrl = `${frontendUrl(this.config)}/dashboard/calendar`;
    const when = this.formatWhen(ev.startsAt, ev.endsAt, ev.allDay);
    const audienceLabel = AUDIENCE_LABELS[audience];

    await eachLimited([...unique.values()], 5, async (recipient) => {
      await this.mail.send(
        calendarEventEmail({
          to: recipient.email,
          name: recipient.name,
          action,
          title: ev.title,
          audienceLabel,
          when,
          location: ev.location || undefined,
          description: ev.description || undefined,
          actorName,
          dashboardUrl,
        }),
      );
    });
  }
}
