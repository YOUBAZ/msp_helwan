import {
  boolean,
  customType,
  date,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { type Answers, DEFAULT_FORM, type Question } from '../events/forms';
import type { PathQuestion } from '../path-test/types';

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull().unique(), // always lower-case
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  status: text('status')
    .$type<'active' | 'disabled'>()
    .notNull()
    .default('active'),
  /** Bumped on password change / disable to invalidate existing logins. */
  tokenVersion: integer('token_version').notNull().default(0),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  createdAt: createdAt(),
  // Profile
  phone: text('phone'),
  birthday: date('birthday'), // 'YYYY-MM-DD'
  gender: text('gender').$type<'male' | 'female'>(),
  linkedinUrl: text('linkedin_url'),
  facebookUrl: text('facebook_url'),
  portfolioUrl: text('portfolio_url'),
  /** 0 = no photo. Bumped on every upload so browsers fetch the new image. */
  avatarVersion: integer('avatar_version').notNull().default(0),
});

const bytea = customType<{ data: Buffer; driverData: Buffer | Uint8Array }>({
  dataType: () => 'bytea',
  fromDriver: (v) => (Buffer.isBuffer(v) ? v : Buffer.from(v)),
});

export const userAvatars = pgTable('user_avatars', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  mime: text('mime').notNull(),
  data: bytea('data').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const roles = pgTable('roles', {
  id: id(),
  name: text('name').notNull().unique(),
  description: text('description').notNull().default(''),
  /** System roles (President) can't be renamed, edited or deleted. */
  isSystem: boolean('is_system').notNull().default(false),
  /**
   * Marks the two roles the Board calendar is shared with. Kept on the role
   * itself (not its name) so renaming keeps access, and a new role that
   * merely has the same name gets none.
   */
  calendarAudience: text('calendar_audience')
    .$type<'high_board' | 'board'>()
    .unique(),
  createdAt: createdAt(),
});

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permission: text('permission').notNull(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permission] })],
);

export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.roleId] })],
);

/** One-time links: invitations and password resets. Only a hash is stored. */
export const accountTokens = pgTable('account_tokens', {
  id: id(),
  type: text('type').$type<'invite' | 'reset'>().notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  email: text('email').notNull(),
  name: text('name').notNull().default(''),
  roleIds: jsonb('role_ids').$type<string[]>().notNull().default([]),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  createdBy: uuid('created_by').references(() => users.id, {
    onDelete: 'set null',
  }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: createdAt(),
});

/** Shared request counters (see RateLimitService). */
export const rateLimits = pgTable('rate_limits', {
  key: text('key').primaryKey(),
  hits: integer('hits').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

export const contactMessages = pgTable('contact_messages', {
  id: id(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  message: text('message').notNull(),
  createdAt: createdAt(),
});

export const subscribers = pgTable('subscribers', {
  id: id(),
  email: text('email').notNull().unique(),
  createdAt: createdAt(),
});

export const seasons = pgTable('seasons', {
  id: id(),
  number: integer('number').notNull().unique(),
  name: text('name').notNull(),
  /** draft: hidden while being built · current: shown by default · archived: read-only history */
  status: text('status')
    .$type<'draft' | 'current' | 'archived'>()
    .notNull()
    .default('draft'),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  createdAt: createdAt(),
});

export const committees = pgTable('committees', {
  id: id(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => seasons.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  track: text('track').$type<'technical' | 'non_technical'>().notNull(),
  icon: text('icon').notNull(),
  description: text('description').notNull().default(''),
  tasks: jsonb('tasks').$type<string[]>().notNull().default([]),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: createdAt(),
});

/** A position in a season's hierarchy (tree via parentId). */
export const hierarchyPositions = pgTable('hierarchy_positions', {
  id: id(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => seasons.id, { onDelete: 'cascade' }),
  parentId: uuid('parent_id'),
  title: text('title').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: createdAt(),
});

/**
 * A person holding a position. New entries must be linked to an account
 * (userId). legacy* fields exist only for seasons from before accounts.
 */
export const hierarchyMembers = pgTable('hierarchy_members', {
  id: id(),
  positionId: uuid('position_id')
    .notNull()
    .references(() => hierarchyPositions.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  legacyName: text('legacy_name'),
  legacyImage: text('legacy_image'),
  legacyLinkedin: text('legacy_linkedin'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: createdAt(),
});

export const mediaAlbums = pgTable('media_albums', {
  id: id(),
  title: text('title').notNull(),
  category: text('category').notNull(),
  eventDate: date('event_date'),
  published: boolean('published').notNull().default(false),
  /** Manual order on the public page: lower first. */
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** A photo or video link inside an album, in display order. */
export const mediaItems = pgTable('media_items', {
  id: id(),
  albumId: uuid('album_id')
    .notNull()
    .references(() => mediaAlbums.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'photo' | 'video'>().notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  /** Photos still served as website files (before the one-time import). */
  legacyPath: text('legacy_path'),
  videoProvider: text('video_provider').$type<
    'youtube' | 'facebook' | 'drive'
  >(),
  embedUrl: text('embed_url'),
  thumbnailUrl: text('thumbnail_url'),
  sourceUrl: text('source_url'),
  createdAt: createdAt(),
});

/** Stored photo files: a full and a small version per photo item. */
export const mediaBlobs = pgTable(
  'media_blobs',
  {
    itemId: uuid('item_id')
      .notNull()
      .references(() => mediaItems.id, { onDelete: 'cascade' }),
    variant: text('variant').$type<'full' | 'small'>().notNull(),
    mime: text('mime').notNull(),
    data: bytea('data').notNull(),
    bytes: integer('bytes').notNull(),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.variant] })],
);

export const events = pgTable('events', {
  id: id(),
  title: text('title').notNull(),
  category: text('category').notNull(),
  description: text('description').notNull().default(''),
  venue: text('venue').notNull(),
  venueMapUrl: text('venue_map_url'),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  /** null = unlimited */
  capacity: integer('capacity'),
  registrationOpen: boolean('registration_open').notNull().default(true),
  registrationDeadline: timestamp('registration_deadline', {
    withTimezone: true,
  }),
  published: boolean('published').notNull().default(false),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  mediaAlbumId: uuid('media_album_id').references(() => mediaAlbums.id, {
    onDelete: 'set null',
  }),
  highlight: text('highlight'),
  partners: jsonb('partners').$type<string[]>().notNull().default([]),
  /** The registration form (see events/forms.ts). */
  form: jsonb('form').$type<Question[]>().notNull().default(DEFAULT_FORM),
  /** Titles of deleted questions that still have answers: {id: title}. */
  removedQuestions: jsonb('removed_questions')
    .$type<Record<string, string>>()
    .notNull()
    .default({}),
  /** Attendance for events that predate check-in. */
  manualAttendance: integer('manual_attendance'),
  coverVersion: integer('cover_version').notNull().default(0),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const eventRegistrations = pgTable('event_registrations', {
  id: id(),
  eventId: uuid('event_id')
    .notNull()
    .references(() => events.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  email: text('email').notNull(), // lower-case
  /** Answers to the event's form: {questionId: text or list}. */
  answers: jsonb('answers').$type<Answers>().notNull().default({}),
  status: text('status')
    .$type<'confirmed' | 'waitlisted' | 'cancelled'>()
    .notNull(),
  /** Secret code in the ticket link and QR. */
  ticketCode: text('ticket_code').notNull().unique(),
  createdAt: createdAt(),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  checkedInAt: timestamp('checked_in_at', { withTimezone: true }),
  reminderSentAt: timestamp('reminder_sent_at', { withTimezone: true }),
  cancelNoticeSentAt: timestamp('cancel_notice_sent_at', {
    withTimezone: true,
  }),
  /** "You haven't booked your interview yet" sent (Recruitment events). */
  interviewNudgeSentAt: timestamp('interview_nudge_sent_at', {
    withTimezone: true,
  }),
});

export const eventCovers = pgTable('event_covers', {
  eventId: uuid('event_id')
    .primaryKey()
    .references(() => events.id, { onDelete: 'cascade' }),
  mime: text('mime').notNull(),
  data: bytea('data').notNull(),
  bytes: integer('bytes').notNull(),
});

/** Presets that pre-fill the "Give points" form. */
export const pointCategories = pgTable('point_categories', {
  id: id(),
  name: text('name').notNull(),
  defaultPoints: integer('default_points').notNull(),
  active: boolean('active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  /** 'event_attendance' = used for automatic check-in points; can't be deleted. */
  systemKey: text('system_key'),
  createdAt: createdAt(),
});

/**
 * The points ledger. Rows are never edited or deleted, only revoked; totals
 * are always summed from the rows that aren't revoked.
 */
export const pointAwards = pgTable('point_awards', {
  id: id(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => seasons.id, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  /** Not used by the UI yet: for per-committee rankings later. */
  committeeId: uuid('committee_id').references(() => committees.id, {
    onDelete: 'set null',
  }),
  categoryId: uuid('category_id').references(() => pointCategories.id, {
    onDelete: 'set null',
  }),
  points: integer('points').notNull(),
  reason: text('reason').notNull(),
  source: text('source').$type<'manual' | 'event'>().notNull(),
  eventId: uuid('event_id').references(() => events.id, {
    onDelete: 'set null',
  }),
  /** null = automatic. */
  awardedBy: uuid('awarded_by').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: createdAt(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  revokedBy: uuid('revoked_by').references(() => users.id, {
    onDelete: 'set null',
  }),
  revokeReason: text('revoke_reason'),
});

/** A season's path test ("Find your path"): questions as JSON, edited whole. */
export const pathTests = pgTable('path_tests', {
  id: id(),
  seasonId: uuid('season_id')
    .notNull()
    .unique()
    .references(() => seasons.id, { onDelete: 'cascade' }),
  published: boolean('published').notNull().default(false),
  intro: text('intro').notNull().default(''),
  questions: jsonb('questions').$type<PathQuestion[]>().notNull().default([]),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** Anonymous usage: one row per finished test, nothing about the person. */
export const pathTestResults = pgTable('path_test_results', {
  id: id(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => seasons.id, { onDelete: 'cascade' }),
  topCommitteeId: uuid('top_committee_id').references(() => committees.id, {
    onDelete: 'set null',
  }),
  createdAt: createdAt(),
});

/** A committee's Head (one) and Vice-heads (any), per season via the committee. */
export const committeeLeaders = pgTable(
  'committee_leaders',
  {
    committeeId: uuid('committee_id')
      .notNull()
      .references(() => committees.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<'head' | 'vice'>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.committeeId, t.userId] })],
);

/** A Recruitment event's interview schedule (Cairo local times). */
export const interviewSchedules = pgTable('interview_schedules', {
  eventId: uuid('event_id')
    .primaryKey()
    .references(() => events.id, { onDelete: 'cascade' }),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => seasons.id, { onDelete: 'cascade' }),
  days: jsonb('days').$type<string[]>().notNull(),
  dayStart: text('day_start').notNull(),
  dayEnd: text('day_end').notNull(),
  slotMinutes: integer('slot_minutes').notNull(),
  /** {committeeId: parallel panels}; missing = 1. */
  panels: jsonb('panels').$type<Record<string, number>>().notNull().default({}),
  open: boolean('open').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** A slot nobody (committeeId null) or one committee can be booked in. */
export const interviewBlocks = pgTable('interview_blocks', {
  id: id(),
  eventId: uuid('event_id')
    .notNull()
    .references(() => events.id, { onDelete: 'cascade' }),
  committeeId: uuid('committee_id').references(() => committees.id, {
    onDelete: 'cascade',
  }),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
});

export const interviewBookings = pgTable('interview_bookings', {
  id: id(),
  eventId: uuid('event_id')
    .notNull()
    .references(() => events.id, { onDelete: 'cascade' }),
  registrationId: uuid('registration_id')
    .notNull()
    .references(() => eventRegistrations.id, { onDelete: 'cascade' }),
  committeeId: uuid('committee_id')
    .notNull()
    .references(() => committees.id, { onDelete: 'cascade' }),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  reminderSentAt: timestamp('reminder_sent_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** A place held for 15 minutes while someone fills in the registration form. */
export const interviewHolds = pgTable('interview_holds', {
  id: id(),
  eventId: uuid('event_id')
    .notNull()
    .references(() => events.id, { onDelete: 'cascade' }),
  committeeId: uuid('committee_id')
    .notNull()
    .references(() => committees.id, { onDelete: 'cascade' }),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  token: text('token').notNull(),
  /** Label of the network that made the hold (see networkKey), to cap them. */
  holder: text('holder'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

/** Board & High Board internal calendar events. */
export const boardCalendarEvents = pgTable('board_calendar_events', {
  id: id(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  audience: text('audience').notNull(), // 'high_board' | 'board' | 'both'
  category: text('category').notNull().default('meeting'),
  color: text('color').notNull().default('blue'),
  location: text('location').notNull().default(''),
  allDay: boolean('all_day').notNull().default(false),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  createdBy: uuid('created_by').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** Bulk / custom email campaigns sent from the dashboard. */
export const emailCampaigns = pgTable('email_campaigns', {
  id: id(),
  createdBy: uuid('created_by').references(() => users.id, {
    onDelete: 'set null',
  }),
  subject: text('subject').notNull(),
  heading: text('heading').notNull(),
  body: text('body').notNull(),
  buttonLabel: text('button_label'),
  buttonUrl: text('button_url'),
  audienceType: text('audience_type')
    .$type<'event' | 'subscribers' | 'members' | 'custom'>()
    .notNull(),
  eventId: uuid('event_id').references(() => events.id, {
    onDelete: 'set null',
  }),
  includeTicketQr: boolean('include_ticket_qr').notNull().default(false),
  filters: jsonb('filters').$type<Record<string, unknown>>().notNull().default({}),
  status: text('status')
    .$type<'queued' | 'sending' | 'completed' | 'partial'>()
    .notNull()
    .default('queued'),
  totalCount: integer('total_count').notNull().default(0),
  sentCount: integer('sent_count').notNull().default(0),
  failedCount: integer('failed_count').notNull().default(0),
  createdAt: createdAt(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
});

/** Per-recipient delivery status for an email campaign. */
export const emailDeliveries = pgTable('email_deliveries', {
  id: id(),
  campaignId: uuid('campaign_id')
    .notNull()
    .references(() => emailCampaigns.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  name: text('name').notNull().default(''),
  registrationId: uuid('registration_id').references(() => eventRegistrations.id, {
    onDelete: 'set null',
  }),
  vars: jsonb('vars').$type<Record<string, string>>().notNull().default({}),
  status: text('status')
    .$type<'pending' | 'sent' | 'failed'>()
    .notNull()
    .default('pending'),
  error: text('error'),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  createdAt: createdAt(),
});
