import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { CurrentUser } from '../access/current-user';
import { eachLimited } from '../common/each-limited';
import { frontendUrl } from '../common/frontend-url';
import { DB, type Database } from '../db/database';
import {
  committees,
  emailCampaigns,
  emailDeliveries,
  eventRegistrations,
  events,
  interviewBookings,
  subscribers,
  users,
} from '../db/schema';
import { qrPng, ticketUrl } from '../events/tickets';
import { formatCairo } from '../events/timeline';
import type {
  AudienceDto,
  CreateCampaignDto,
  TestCampaignDto,
} from './campaigns.dto';
import { MailService, type Mail } from './mail.service';
import { esc, layout } from './templates';

type ResolvedRecipient = {
  email: string;
  name: string;
  registrationId?: string;
  ticketCode?: string;
  vars: Record<string, string>;
};

const MAIL_CONCURRENCY = 3;
const DEFAULT_BUDGET_MS = 40_000;

function interpolate(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) =>
    key in vars ? vars[key] : '',
  );
}

function bodyToHtmlParagraphs(body: string): string[] {
  return body
    .split(/\r?\n\s*\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<span dir="auto">${esc(p).replace(/\r?\n/g, '<br>')}</span>`);
}

export function renderCustomCampaignEmail(
  opts: {
    to: string;
    subject: string;
    heading: string;
    body: string;
    buttonLabel?: string | null;
    buttonUrl?: string | null;
  },
  vars: Record<string, string>,
  qr?: Buffer,
): Mail {
  const subject = interpolate(opts.subject, vars);
  const heading = interpolate(opts.heading, vars);
  const body = interpolate(opts.body, vars);
  const buttonLabel = opts.buttonLabel
    ? interpolate(opts.buttonLabel, vars)
    : undefined;
  const buttonUrl = opts.buttonUrl
    ? interpolate(opts.buttonUrl, vars)
    : undefined;

  const paragraphs = bodyToHtmlParagraphs(body);
  if (qr) {
    paragraphs.push(
      'Show this QR code at the entrance:',
      '<img src="cid:ticket-qr" alt="Entrance QR code" width="220" height="220" style="display:block;border:8px solid #fff;border-radius:12px">',
    );
  }

  const button =
    buttonLabel && buttonUrl
      ? { label: buttonLabel, url: buttonUrl }
      : undefined;

  const textParts = [
    heading,
    body,
    button ? `${button.label}: ${button.url}` : '',
    vars.ticketLink ? `Your ticket: ${vars.ticketLink}` : '',
  ].filter(Boolean);

  return {
    to: opts.to,
    subject,
    html: layout({ heading, paragraphs, button }),
    text: textParts.join('\n\n'),
    ...(qr
      ? {
          attachments: [
            { filename: 'ticket-qr.png', content: qr, cid: 'ticket-qr' },
          ],
        }
      : {}),
  };
}

@Injectable()
export class CampaignsService {
  private readonly site: string;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly mail: MailService,
    config: ConfigService,
  ) {
    this.site = frontendUrl(config);
  }

  private async resolveEventRecipients(
    dto: AudienceDto,
  ): Promise<ResolvedRecipient[]> {
    if (!dto.eventId) {
      throw new BadRequestException(
        'eventId is required when targeting event applicants.',
      );
    }
    const [ev] = await this.db
      .select()
      .from(events)
      .where(eq(events.id, dto.eventId));
    if (!ev) throw new NotFoundException('Event not found.');

    const filter = dto.eventFilter ?? {};
    const status = filter.status ?? 'confirmed';
    const conds = [eq(eventRegistrations.eventId, ev.id)];
    if (status !== 'all') {
      conds.push(eq(eventRegistrations.status, status));
    }
    let regs = await this.db
      .select()
      .from(eventRegistrations)
      .where(and(...conds));

    if (filter.registrationIds?.length) {
      const only = new Set(filter.registrationIds);
      regs = regs.filter((r) => only.has(r.id));
    }

    const bookingsByReg = new Map<
      string,
      { committee: string; startsAt: Date }[]
    >();
    if (regs.length > 0) {
      const rows = await this.db
        .select({
          registrationId: interviewBookings.registrationId,
          startsAt: interviewBookings.startsAt,
          committee: committees.name,
        })
        .from(interviewBookings)
        .innerJoin(committees, eq(committees.id, interviewBookings.committeeId))
        .where(
          inArray(
            interviewBookings.registrationId,
            regs.map((r) => r.id),
          ),
        );
      for (const row of rows) {
        const list = bookingsByReg.get(row.registrationId) ?? [];
        list.push({ committee: row.committee, startsAt: row.startsAt });
        bookingsByReg.set(row.registrationId, list);
      }
    }

    const interviewFilter = filter.interviewFilter ?? 'all';
    if (interviewFilter === 'booked') {
      regs = regs.filter((r) => (bookingsByReg.get(r.id)?.length ?? 0) > 0);
    } else if (interviewFilter === 'not_booked') {
      regs = regs.filter((r) => (bookingsByReg.get(r.id)?.length ?? 0) === 0);
    } else if (interviewFilter === 'checked_in') {
      regs = regs.filter((r) => !!r.checkedInAt);
    }

    const seen = new Set<string>();
    const out: ResolvedRecipient[] = [];
    for (const r of regs) {
      const email = r.email.trim().toLowerCase();
      if (seen.has(email)) continue;
      seen.add(email);
      const items = bookingsByReg.get(r.id) ?? [];
      const interviewTime = items.length
        ? items
            .map(
              (i) =>
                `${i.committee}: ${formatCairo(new Date(i.startsAt))} (Cairo time)`,
            )
            .join(', ')
        : 'Not booked yet';
      out.push({
        email,
        name: r.name,
        registrationId: r.id,
        ticketCode: r.ticketCode,
        vars: {
          name: r.name,
          firstName: r.name.split(' ')[0] || r.name,
          eventTitle: ev.title,
          venue: ev.venue,
          venueMapUrl: ev.venueMapUrl ?? '',
          ticketLink: ticketUrl(this.site, r.ticketCode),
          interviewTime,
        },
      });
    }
    return out;
  }

  async resolveRecipients(dto: AudienceDto): Promise<ResolvedRecipient[]> {
    if (dto.audienceType === 'event') {
      return this.resolveEventRecipients(dto);
    }

    const seen = new Set<string>();
    const out: ResolvedRecipient[] = [];

    if (dto.audienceType === 'subscribers') {
      const rows = await this.db.select().from(subscribers);
      for (const s of rows) {
        const email = s.email.trim().toLowerCase();
        if (seen.has(email)) continue;
        seen.add(email);
        out.push({
          email,
          name: 'Subscriber',
          vars: { name: 'Subscriber', firstName: 'there' },
        });
      }
      return out;
    }

    if (dto.audienceType === 'members') {
      const rows = await this.db
        .select({ email: users.email, name: users.name })
        .from(users)
        .where(eq(users.status, 'active'));
      for (const u of rows) {
        const email = u.email.trim().toLowerCase();
        if (seen.has(email)) continue;
        seen.add(email);
        out.push({
          email,
          name: u.name,
          vars: {
            name: u.name,
            firstName: u.name.split(' ')[0] || u.name,
          },
        });
      }
      return out;
    }

    const custom = dto.customRecipients ?? [];
    if (!custom.length) {
      throw new BadRequestException(
        'Please provide at least one valid recipient email.',
      );
    }
    for (const c of custom) {
      const email = c.email.trim().toLowerCase();
      if (seen.has(email)) continue;
      seen.add(email);
      const name = c.name?.trim() || 'there';
      out.push({
        email,
        name,
        vars: {
          name,
          firstName: name.split(' ')[0] || 'there',
        },
      });
    }
    return out;
  }

  async preview(dto: AudienceDto) {
    const recipients = await this.resolveRecipients(dto);
    return {
      totalCount: recipients.length,
      sample: recipients.slice(0, 10).map((r) => ({
        email: r.email,
        name: r.name,
      })),
      mailEnabled: this.mail.enabled,
    };
  }

  async sendTest(dto: TestCampaignDto, user: CurrentUser) {
    let eventVars: Record<string, string> = {};
    if (dto.eventId) {
      const [ev] = await this.db
        .select()
        .from(events)
        .where(eq(events.id, dto.eventId));
      if (!ev) throw new NotFoundException('Event not found.');
      // The test shows what a real recipient gets: an interview time (the
      // event's earliest booked one, as an example), never the event's start.
      const [example] = await this.db
        .select({
          startsAt: interviewBookings.startsAt,
          committee: committees.name,
        })
        .from(interviewBookings)
        .innerJoin(committees, eq(committees.id, interviewBookings.committeeId))
        .where(eq(interviewBookings.eventId, ev.id))
        .orderBy(asc(interviewBookings.startsAt))
        .limit(1);
      eventVars = {
        eventTitle: ev.title,
        venue: ev.venue,
        venueMapUrl: ev.venueMapUrl ?? '',
        ticketLink: `${this.site}/tickets/sample-preview`,
        interviewTime: example
          ? `${example.committee}: ${formatCairo(example.startsAt)} (Cairo time)`
          : 'Not booked yet',
      };
    }

    const vars: Record<string, string> = {
      name: user.name,
      firstName: user.name.split(' ')[0] || user.name,
      ...eventVars,
    };
    const qr = dto.includeTicketQr
      ? await qrPng(`${this.site}/tickets/sample-preview`)
      : undefined;

    const ok = await this.mail.send(
      renderCustomCampaignEmail(
        {
          to: user.email,
          subject: `[TEST] ${dto.subject}`,
          heading: dto.heading,
          body: dto.body,
          buttonLabel: dto.buttonLabel,
          buttonUrl: dto.buttonUrl,
        },
        vars,
        qr,
      ),
    );
    return { sent: ok, to: user.email, mailEnabled: this.mail.enabled };
  }

  async createAndSend(dto: CreateCampaignDto, user: CurrentUser) {
    if (dto.includeTicketQr && dto.audienceType !== 'event') {
      throw new BadRequestException(
        'Ticket QR codes can only be attached when targeting an event.',
      );
    }
    const recipients = await this.resolveRecipients(dto);
    if (!recipients.length) {
      throw new BadRequestException(
        'No recipients matched the selected audience.',
      );
    }

    const campaignId = await this.db.transaction(async (tx) => {
      const [c] = await tx
        .insert(emailCampaigns)
        .values({
          createdBy: user.id,
          subject: dto.subject,
          heading: dto.heading,
          body: dto.body,
          buttonLabel: dto.buttonLabel ?? null,
          buttonUrl: dto.buttonUrl ?? null,
          audienceType: dto.audienceType,
          eventId: dto.eventId ?? null,
          includeTicketQr: !!dto.includeTicketQr,
          filters: (dto.eventFilter ?? {}) as Record<string, unknown>,
          status: 'queued',
          totalCount: recipients.length,
        })
        .returning({ id: emailCampaigns.id });

      await tx.insert(emailDeliveries).values(
        recipients.map((r) => ({
          campaignId: c.id,
          email: r.email,
          name: r.name,
          registrationId: r.registrationId ?? null,
          vars: r.vars,
          status: 'pending' as const,
        })),
      );

      return c.id;
    });

    return this.processCampaign(campaignId);
  }

  async processCampaign(campaignId: string, budgetMs = DEFAULT_BUDGET_MS) {
    const [campaign] = await this.db
      .select()
      .from(emailCampaigns)
      .where(eq(emailCampaigns.id, campaignId));
    if (!campaign) throw new NotFoundException('Campaign not found.');

    await this.db
      .update(emailCampaigns)
      .set({ status: 'sending' })
      .where(eq(emailCampaigns.id, campaignId));

    const pending = await this.db
      .select()
      .from(emailDeliveries)
      .where(
        and(
          eq(emailDeliveries.campaignId, campaignId),
          eq(emailDeliveries.status, 'pending'),
        ),
      );

    const regTickets = new Map<string, string>();
    if (campaign.includeTicketQr && pending.length > 0) {
      const regIds = pending
        .map((d) => d.registrationId)
        .filter((id): id is string => !!id);
      if (regIds.length > 0) {
        const rows = await this.db
          .select({
            id: eventRegistrations.id,
            ticketCode: eventRegistrations.ticketCode,
          })
          .from(eventRegistrations)
          .where(inArray(eventRegistrations.id, regIds));
        for (const r of rows) regTickets.set(r.id, r.ticketCode);
      }
    }

    const deadline = Date.now() + budgetMs;
    await eachLimited(pending, MAIL_CONCURRENCY, async (d) => {
      if (Date.now() > deadline) return;
      const ticketCode = d.registrationId
        ? regTickets.get(d.registrationId)
        : undefined;
      const qr =
        campaign.includeTicketQr && ticketCode
          ? await qrPng(ticketUrl(this.site, ticketCode))
          : undefined;

      const ok = await this.mail.send(
        renderCustomCampaignEmail(
          {
            to: d.email,
            subject: campaign.subject,
            heading: campaign.heading,
            body: campaign.body,
            buttonLabel: campaign.buttonLabel,
            buttonUrl: campaign.buttonUrl,
          },
          d.vars,
          qr,
        ),
      );

      await this.db
        .update(emailDeliveries)
        .set({
          status: ok ? 'sent' : 'failed',
          error: ok
            ? null
            : this.mail.enabled
              ? 'SMTP delivery failed'
              : 'SMTP_HOST is not configured',
          sentAt: ok ? new Date() : null,
        })
        .where(eq(emailDeliveries.id, d.id));
    });

    return this.refreshAndGetCampaign(campaignId);
  }

  async retryFailed(campaignId: string) {
    const [campaign] = await this.db
      .select()
      .from(emailCampaigns)
      .where(eq(emailCampaigns.id, campaignId));
    if (!campaign) throw new NotFoundException('Campaign not found.');

    await this.db
      .update(emailDeliveries)
      .set({ status: 'pending', error: null })
      .where(
        and(
          eq(emailDeliveries.campaignId, campaignId),
          eq(emailDeliveries.status, 'failed'),
        ),
      );

    return this.processCampaign(campaignId);
  }

  private async refreshAndGetCampaign(campaignId: string) {
    const rows = await this.db
      .select({ status: emailDeliveries.status })
      .from(emailDeliveries)
      .where(eq(emailDeliveries.campaignId, campaignId));

    let sentCount = 0;
    let failedCount = 0;
    let pendingCount = 0;
    for (const r of rows) {
      if (r.status === 'sent') sentCount++;
      else if (r.status === 'failed') failedCount++;
      else pendingCount++;
    }

    const status =
      pendingCount > 0 ? 'partial' : failedCount > 0 ? 'partial' : 'completed';

    const [updated] = await this.db
      .update(emailCampaigns)
      .set({
        sentCount,
        failedCount,
        status,
        completedAt: pendingCount === 0 ? new Date() : null,
      })
      .where(eq(emailCampaigns.id, campaignId))
      .returning();

    return { ...updated, pendingCount };
  }

  async listCampaigns() {
    const rows = await this.db
      .select({
        id: emailCampaigns.id,
        subject: emailCampaigns.subject,
        heading: emailCampaigns.heading,
        audienceType: emailCampaigns.audienceType,
        eventId: emailCampaigns.eventId,
        includeTicketQr: emailCampaigns.includeTicketQr,
        status: emailCampaigns.status,
        totalCount: emailCampaigns.totalCount,
        sentCount: emailCampaigns.sentCount,
        failedCount: emailCampaigns.failedCount,
        createdAt: emailCampaigns.createdAt,
        completedAt: emailCampaigns.completedAt,
        createdByName: users.name,
      })
      .from(emailCampaigns)
      .leftJoin(users, eq(users.id, emailCampaigns.createdBy))
      .orderBy(desc(emailCampaigns.createdAt))
      .limit(50);

    return rows;
  }

  async getCampaign(id: string) {
    const [campaign] = await this.db
      .select()
      .from(emailCampaigns)
      .where(eq(emailCampaigns.id, id));
    if (!campaign) throw new NotFoundException('Campaign not found.');

    const deliveries = await this.db
      .select({
        id: emailDeliveries.id,
        email: emailDeliveries.email,
        name: emailDeliveries.name,
        status: emailDeliveries.status,
        error: emailDeliveries.error,
        sentAt: emailDeliveries.sentAt,
      })
      .from(emailDeliveries)
      .where(eq(emailDeliveries.campaignId, id))
      .orderBy(emailDeliveries.status, emailDeliveries.email)
      .limit(200);

    return { ...campaign, deliveries };
  }
}
