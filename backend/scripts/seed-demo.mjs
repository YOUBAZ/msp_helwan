#!/usr/bin/env node
/**
 * Fill the local database with demo data that covers every feature and the
 * interesting cases (full events, waiting lists, cancellations, check-ins,
 * interviews on several committees, schedule changes, leaders, points…).
 *
 *   npm run seed:demo            add the demo data (refuses if it's already there)
 *   npm run seed:demo -- --reset remove the demo data, then add it again
 *   npm run seed:demo -- --remove remove the demo data only
 *
 * Everything it adds is marked so it can be removed again:
 *   - accounts and emails end in @demo.msphelwan.test (password Demo1234!)
 *   - events and media albums start with "Demo · "
 *   - roles have a description starting with "[demo]"
 *   - the extra season is "Season 28 (Demo)"
 * It never changes existing rows, except: if the current season has no
 * committees yet, it adds the standard 14 (they stay on --remove), and it
 * adds a path test to the current season if it has none.
 *
 * Uses DATABASE_URL from backend/.env (PostgreSQL only). Local databases
 * only: it refuses to add demo data anywhere else, because the demo accounts
 * share a public password (--allow-remote overrides, for throwaway test
 * databases; --remove works everywhere).
 */
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';

const DOMAIN = 'demo.msphelwan.test';
const PASSWORD = 'Demo1234!';
const DEMO_SEASON = 'Season 28 (Demo)';
const args = new Set(process.argv.slice(2));

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set (backend/.env). This script needs PostgreSQL.');
  process.exit(1);
}

// The demo accounts share a password that is public (it is in this file) and
// some can manage members and events, so they must never reach a real
// database. Removing demo data is always allowed.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', 'db']);
const dbHost = (() => {
  try {
    return new URL(process.env.DATABASE_URL).hostname.toLowerCase();
  } catch {
    return '';
  }
})();
if (!args.has('--remove') && !LOCAL_HOSTS.has(dbHost) && !args.has('--allow-remote')) {
  console.error(
    `Refusing to add demo data: DATABASE_URL points at "${dbHost || 'an unknown host'}", not a local database.\n` +
      `The demo accounts use the public password "${PASSWORD}" and some have admin permissions.\n` +
      'For a throwaway test database only, add --allow-remote. To clean up: npm run seed:demo -- --remove',
  );
  process.exit(1);
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// ---------- helpers ----------

const DAY = 24 * 3600 * 1000;
const now = new Date();
const email = (slug) => `${slug}@${DOMAIN}`;
const code = () => randomBytes(32).toString('base64url');
/** 1×1 PNG: enough for avatars, covers and photo blobs. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (list) => list[Math.floor(rand() * list.length)];

const cairoDay = (d) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
/** The Cairo calendar day `n` days from now. */
const dayIn = (n) => cairoDay(new Date(now.getTime() + n * DAY));
const offsetFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Africa/Cairo',
  timeZoneName: 'longOffset',
});
const cairoOffset = (at) => {
  const name = offsetFmt.formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+02:00';
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name);
  const mins = Number(m[2]) * 60 + Number(m[3] ?? 0);
  return m[1] === '-' ? -mins : mins;
};
/** Cairo wall-clock time → Date. */
const cairo = (day, hhmm) => {
  const [y, mo, d] = day.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  let at = new Date(wall - cairoOffset(new Date(wall)) * 60_000);
  at = new Date(wall - cairoOffset(at) * 60_000);
  return at;
};
const addMin = (d, m) => new Date(d.getTime() + m * 60_000);

const FIRST = ['Ahmed', 'Mohamed', 'Omar', 'Youssef', 'Mariam', 'Nour', 'Salma', 'Hana', 'Karim', 'Ali', 'Mostafa', 'Farida', 'Malak', 'Ziad', 'Laila', 'Hassan', 'Yasmin', 'Seif', 'Rana', 'Tarek', 'Habiba', 'Amr', 'Jana', 'Khaled', 'Menna', 'Adham', 'Dina', 'Marwan', 'Sara', 'Hazem'];
const LAST = ['Adel', 'Hassan', 'Khaled', 'Mahmoud', 'Ibrahim', 'Saeed', 'Fathy', 'Mansour', 'Gamal', 'Samir', 'Fouad', 'Nabil', 'Ramadan', 'Zaki', 'Hamdy', 'Lotfy', 'Sherif', 'Ashraf'];
const FACULTIES = ['Computers & AI', 'Engineering', 'Commerce', 'Arts', 'Science', 'Applied Arts'];
let nameIdx = 0;
const nextName = () => {
  const n = `${FIRST[nameIdx % FIRST.length]} ${LAST[(nameIdx * 7) % LAST.length]}`;
  nameIdx++;
  return n;
};
const slug = (name, n) => `${name.toLowerCase().replace(/[^a-z]+/g, '.')}${n}`;

const COMMITTEES = [
  ['AI & Data Science', 'technical', 'brain', 'Harnessing the power of data and machine learning to build intelligent systems.', ['Machine Learning Models', 'Deep Learning', 'Data Analysis', 'Neural Networks']],
  ['Front End & UI/UX', 'technical', 'layout', 'Designing and building responsive, high-performance user interfaces with seamless UX.', ['React.js Development', 'UI/UX Design Principles', 'Responsive Design', 'API Integration']],
  ['Back End', 'technical', 'database', 'Powering applications with secure server-side logic and scalable databases.', ['Server-side Logic', 'Database Management', 'API Security', 'Microservices Architecture']],
  ['Software Testing', 'technical', 'shield', 'Ensuring the highest software quality through automated and manual testing.', ['Unit & Integration Testing', 'Bug Tracking', 'Performance Testing', 'QA Automation']],
  ['Native Mobile (Swift/Kotlin)', 'technical', 'smartphone', 'Developing high-quality native iOS and Android apps using modern languages.', ['Swift (iOS Development)', 'Kotlin (Android Development)', 'Mobile Architecture', 'Platform Integration']],
  ['DevOps & Cloud', 'technical', 'cloud', 'Optimizing development lifecycles with cloud infrastructure and automation.', ['CI/CD Pipelines', 'Docker & Kubernetes', 'Cloud Infrastructure', 'Automation Scripts']],
  ['Network & Cyber Security', 'technical', 'lock', 'Securing digital infrastructures and defending against cyber threats.', ['Network Security', 'Ethical Hacking', 'Vulnerability Assessment', 'Data Encryption']],
  ['Problem Solving', 'technical', 'zap', 'Developing advanced algorithmic thinking and competitive programming skills.', ['Data Structures', 'Competitive Programming', 'Complex Algorithms', 'Logical Reasoning']],
  ['HR (Human Resources)', 'non_technical', 'users', 'Managing human capital and fostering a healthy organizational culture within MSP.', ['Recruitment & Onboarding', 'Evaluation & Probation', 'Attendance & Discipline', 'Performance Reviews']],
  ['PR (Public Relations)', 'non_technical', 'megaphone', 'Managing MSP’s reputation, official communication, and representing MSP professionally.', ['Image Management', 'External Communication', 'CSR Initiatives', 'Internal Bonding Events']],
  ['Marketing', 'non_technical', 'trending', 'Executing strategies to promote MSP’s brand and events, focusing on growth and engagement.', ['Campaign Strategies', 'Event Promotion', 'Audience Research', 'Social Media Growth']],
  ['Media', 'non_technical', 'video', 'Responsible for MSP’s visual identity and producing all visual and digital content.', ['Graphic Design', 'Video Editing', 'Photography Coverage', 'Brand Consistency']],
  ['Event Management', 'non_technical', 'calendar', 'Planning, organizing, and executing events from concept to professional completion.', ['Logistics & Venue', 'On-ground Operations', 'Committee Coordination', 'Post-event Evaluation']],
  ['BD (Business Development)', 'non_technical', 'briefcase', 'Growing MSP through strategic partnerships and securing financial or in-kind support.', ['Sponsors & Partners', 'Negotiation & Deals', 'Budget Planning', 'Partner Relationships']],
];

const DEFAULT_FORM = [
  { id: 'phone', type: 'short', title: 'Phone', required: true },
  { id: 'faculty', type: 'short', title: 'Faculty', required: true },
  { id: 'year', type: 'short', title: 'Academic year', required: true },
];
const answersFor = (i, extra = {}) => ({
  phone: `+20 10${String(10000000 + i * 7919).slice(0, 8)}`,
  faculty: FACULTIES[i % FACULTIES.length],
  year: String((i % 4) + 1),
  ...extra,
});

// ---------- remove ----------

async function remove(c) {
  const demoUsers = (await c.query(`SELECT id FROM users WHERE email LIKE $1`, [`%@${DOMAIN}`])).rows.map((r) => r.id);
  // Positions this script created hold demo people.
  if (demoUsers.length) {
    await c.query(
      `DELETE FROM hierarchy_positions WHERE id IN (
         SELECT position_id FROM hierarchy_members WHERE user_id = ANY($1::uuid[]))`,
      [demoUsers],
    );
  }
  await c.query(`DELETE FROM events WHERE title LIKE 'Demo · %'`);
  await c.query(`DELETE FROM media_albums WHERE title LIKE 'Demo · %'`);
  await c.query(`DELETE FROM seasons WHERE name = $1`, [DEMO_SEASON]);
  await c.query(`DELETE FROM account_tokens WHERE email LIKE $1`, [`%@${DOMAIN}`]);
  await c.query(`DELETE FROM users WHERE email LIKE $1`, [`%@${DOMAIN}`]);
  await c.query(`DELETE FROM roles WHERE description LIKE '[demo]%'`);
  await c.query(`DELETE FROM contact_messages WHERE email LIKE $1`, [`%@${DOMAIN}`]);
  await c.query(`DELETE FROM subscribers WHERE email LIKE $1`, [`%@${DOMAIN}`]);
}

// ---------- seed ----------

async function insert(c, table, row) {
  const cols = Object.keys(row);
  const vals = Object.values(row).map((v) =>
    v !== null && typeof v === 'object' && !(v instanceof Date) && !Buffer.isBuffer(v) ? JSON.stringify(v) : v,
  );
  const r = await c.query(
    `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
    vals,
  );
  return r.rows[0];
}

async function seedAll(c) {
  const hash = bcrypt.hashSync(PASSWORD, 10);
  const stats = {};
  const count = (k, n = 1) => (stats[k] = (stats[k] ?? 0) + n);

  // --- seasons ---
  const current =
    (await c.query(`SELECT * FROM seasons WHERE status = 'current' ORDER BY number DESC LIMIT 1`)).rows[0] ??
    (await c.query(`SELECT * FROM seasons ORDER BY number DESC LIMIT 1`)).rows[0];
  if (!current) throw new Error('No season found. Publish a season under Team Hierarchy first.');
  const maxNumber = (await c.query(`SELECT max(number) n FROM seasons`)).rows[0].n;
  const demoSeason = await insert(c, 'seasons', { number: Math.max(28, maxNumber + 1), name: DEMO_SEASON, status: 'draft' });
  count('seasons');

  // --- committees ---
  let currentCommittees = (await c.query(`SELECT * FROM committees WHERE season_id = $1 ORDER BY track, sort_order`, [current.id])).rows;
  if (currentCommittees.length === 0) {
    for (const [i, [name, track, icon, description, tasks]] of COMMITTEES.entries()) {
      await insert(c, 'committees', { season_id: current.id, name, track, icon, description, tasks, sort_order: i % 8 });
      count('committees (current season, kept on --remove)');
    }
    currentCommittees = (await c.query(`SELECT * FROM committees WHERE season_id = $1 ORDER BY track, sort_order`, [current.id])).rows;
  }
  const byName = (list, n) => list.find((x) => x.name === n);
  const demoCommittees = [];
  for (const [i, n] of ['Back End', 'Front End & UI/UX', 'HR (Human Resources)', 'Media', 'Marketing'].entries()) {
    const [name, track, icon, description, tasks] = COMMITTEES.find((x) => x[0] === n);
    demoCommittees.push(await insert(c, 'committees', { season_id: demoSeason.id, name, track, icon, description, tasks, sort_order: i }));
    count('committees');
  }

  // --- roles ---
  const roleId = async (name) => (await c.query(`SELECT id FROM roles WHERE name = $1`, [name])).rows[0]?.id;
  const makeRole = async (name, description, perms) => {
    const r = await insert(c, 'roles', { name, description: `[demo] ${description}` });
    for (const p of perms) await insert(c, 'role_permissions', { role_id: r.id, permission: p });
    count('roles');
    return r.id;
  };
  const roles = {
    member: (await roleId('Member')) ?? (await makeRole('Demo Member', 'Regular member', [])),
    board: (await roleId('Board')) ?? (await makeRole('Demo Board', 'Board', ['members.view'])),
    highBoard: (await roleId('High Board')) ?? (await makeRole('Demo High Board', 'High board', ['members.view', 'members.invite'])),
    hr: await makeRole('Demo HR Team', 'Runs recruitment and interviews', ['members.view', 'members.invite', 'events.manage', 'events.checkin', 'interviews.manage', 'points.award']),
    media: await makeRole('Demo Media Team', 'Manages the media gallery', ['media.manage']),
    door: await makeRole('Demo Door Volunteers', 'Checks people in at events', ['events.checkin']),
    points: await makeRole('Demo Points Managers', 'Manages points', ['points.award', 'points.manage']),
    content: await makeRole('Demo Content Team', 'Committees, hierarchy, path test', ['committees.manage', 'seasons.manage', 'pathtest.manage']),
  };

  // --- people ---
  const people = [];
  const person = async (opts) => {
    const name = opts.name ?? nextName();
    const u = await insert(c, 'users', {
      email: email(slug(name, people.length + 1)),
      name,
      password_hash: hash,
      status: opts.disabled ? 'disabled' : 'active',
      last_login_at: opts.neverLoggedIn ? null : new Date(now.getTime() - Math.floor(rand() * 20) * DAY),
      phone: opts.bare ? null : `+20 11${String(20000000 + people.length * 4241).slice(0, 8)}`,
      birthday: opts.bare ? null : `200${people.length % 6}-0${(people.length % 9) + 1}-1${people.length % 9}`,
      gender: opts.bare ? null : people.length % 2 ? 'female' : 'male',
      linkedin_url: opts.bare ? null : `https://www.linkedin.com/in/${slug(name, people.length)}`,
      facebook_url: people.length % 3 === 0 && !opts.bare ? `https://facebook.com/${slug(name, people.length)}` : null,
      portfolio_url: people.length % 4 === 0 && !opts.bare ? `https://${slug(name, people.length)}.dev` : null,
      avatar_version: opts.avatar ? 1 : 0,
    });
    if (opts.avatar) await insert(c, 'user_avatars', { user_id: u.id, mime: 'image/png', data: PNG });
    for (const r of opts.roles ?? []) await insert(c, 'user_roles', { user_id: u.id, role_id: r });
    people.push(u);
    count('users');
    return u;
  };
  const vp = await person({ name: 'Mariam Adel', roles: [roles.highBoard, roles.content], avatar: true });
  const hrDirector = await person({ name: 'Omar Khaled', roles: [roles.highBoard, roles.hr, roles.points], avatar: true });
  const techDirector = await person({ name: 'Nour Hassan', roles: [roles.highBoard], avatar: true });
  const opsDirector = await person({ name: 'Karim Mansour', roles: [roles.highBoard, roles.media] });

  // Leaders of the current season's committees: most have a head and a vice,
  // one has two vices, one only a head, two have nobody yet.
  const leadersOf = new Map();
  for (const [i, cm] of currentCommittees.entries()) {
    if (i === currentCommittees.length - 1 || i === 6) continue; // no leaders yet
    const head = await person({ roles: [roles.board, i % 3 === 0 ? roles.points : roles.door], avatar: i % 2 === 0 });
    await insert(c, 'committee_leaders', { committee_id: cm.id, user_id: head.id, role: 'head' });
    const list = [head];
    if (i !== 4) {
      const vice = await person({ roles: [roles.board] });
      await insert(c, 'committee_leaders', { committee_id: cm.id, user_id: vice.id, role: 'vice' });
      list.push(vice);
    }
    if (i === 2) {
      const vice2 = await person({ roles: [roles.board] });
      await insert(c, 'committee_leaders', { committee_id: cm.id, user_id: vice2.id, role: 'vice' });
      list.push(vice2);
    }
    leadersOf.set(cm.id, list);
    count('committee leaders', list.length);
  }
  // The incoming board (demo draft season) has leaders for two committees.
  for (const cm of demoCommittees.slice(0, 2)) {
    const head = await person({ roles: [roles.member] });
    await insert(c, 'committee_leaders', { committee_id: cm.id, user_id: head.id, role: 'head' });
    count('committee leaders');
  }
  const members = [];
  for (let i = 0; i < 14; i++) members.push(await person({ roles: [roles.member], avatar: i % 5 === 0, bare: i % 6 === 5 }));
  await person({ name: 'Disabled Account', roles: [roles.member], disabled: true });
  await person({ name: 'No Role Yet', roles: [], neverLoggedIn: true, bare: true });
  const door = await person({ name: 'Door Volunteer', roles: [roles.door] });

  // --- account tokens: pending invite, expired invite, used reset ---
  const token = () => randomBytes(32).toString('hex');
  await insert(c, 'account_tokens', { type: 'invite', token_hash: token(), email: email('pending.invite'), name: 'Pending Invite', role_ids: [roles.member], created_by: hrDirector.id, expires_at: new Date(now.getTime() + 5 * DAY) });
  await insert(c, 'account_tokens', { type: 'invite', token_hash: token(), email: email('expired.invite'), name: 'Expired Invite', role_ids: [roles.board], created_by: hrDirector.id, expires_at: new Date(now.getTime() - 2 * DAY) });
  await insert(c, 'account_tokens', { type: 'reset', token_hash: token(), email: members[0].email, user_id: members[0].id, created_by: vp.id, expires_at: new Date(now.getTime() - 1 * DAY), used_at: new Date(now.getTime() - 1.5 * DAY) });
  count('account tokens', 3);

  // --- contact messages and subscribers ---
  for (const [i, msg] of ['When does the next recruitment open?', 'Can our company sponsor your hackathon?', 'I missed the Flutter bootcamp, is there a recording?', 'How do I join the Media committee?'].entries()) {
    await insert(c, 'contact_messages', { name: FIRST[i + 10] + ' ' + LAST[i], email: email(`visitor${i + 1}`), message: msg, created_at: new Date(now.getTime() - (i + 1) * 3 * DAY) });
    count('contact messages');
  }
  for (let i = 1; i <= 8; i++) {
    await insert(c, 'subscribers', { email: email(`subscriber${i}`), created_at: new Date(now.getTime() - i * 4 * DAY) });
    count('subscribers');
  }

  // --- hierarchy (current season + demo season) ---
  const root =
    (await c.query(`SELECT * FROM hierarchy_positions WHERE season_id = $1 AND parent_id IS NULL ORDER BY sort_order LIMIT 1`, [current.id])).rows[0] ??
    (await insert(c, 'hierarchy_positions', { season_id: current.id, title: 'President' }));
  const position = async (seasonId, parentId, title, holders, sort = 0) => {
    const p = await insert(c, 'hierarchy_positions', { season_id: seasonId, parent_id: parentId, title, sort_order: sort });
    for (const [i, u] of holders.entries()) await insert(c, 'hierarchy_members', { position_id: p.id, user_id: u.id, sort_order: i });
    count('hierarchy positions');
    count('hierarchy members', holders.length);
    return p;
  };
  const vpPos = await position(current.id, root.id, 'Vice President', [vp], 10);
  const tech = await position(current.id, vpPos.id, 'Technical Director', [techDirector], 0);
  const ops = await position(current.id, vpPos.id, 'Operations Director', [opsDirector], 1);
  await position(current.id, vpPos.id, 'HR Director', [hrDirector], 2);
  for (const [i, cm] of currentCommittees.entries()) {
    const list = leadersOf.get(cm.id);
    if (!list) continue;
    await position(current.id, cm.track === 'technical' ? tech.id : ops.id, `${cm.name} Leaders`, list, i);
  }
  const demoRoot = await position(demoSeason.id, null, 'President (elect)', [vp], 0);
  await position(demoSeason.id, demoRoot.id, 'Vice President (elect)', [techDirector], 0);

  // --- path test for the current season (copied from another season by committee name) ---
  const hasTest = (await c.query(`SELECT 1 FROM path_tests WHERE season_id = $1`, [current.id])).rows.length > 0;
  const source = (await c.query(`SELECT pt.*, s.id sid FROM path_tests pt JOIN seasons s ON s.id = pt.season_id WHERE pt.season_id <> $1 LIMIT 1`, [current.id])).rows[0];
  if (!hasTest && source) {
    const srcNames = new Map((await c.query(`SELECT id, name FROM committees WHERE season_id = $1`, [source.sid])).rows.map((r) => [r.id, r.name]));
    const toId = new Map(currentCommittees.map((x) => [x.name.toLowerCase(), x.id]));
    const questions = source.questions.map((q) => ({
      id: randomUUID(),
      text: q.text,
      answers: q.answers.map((a) => ({
        id: randomUUID(),
        text: a.text,
        points: a.points.flatMap((p) => {
          const id = toId.get((srcNames.get(p.committeeId) ?? '').toLowerCase());
          return id ? [{ committeeId: id, points: p.points }] : [];
        }),
      })),
    }));
    await insert(c, 'path_tests', { season_id: current.id, published: true, intro: source.intro, questions });
    count('path tests (current season, kept on --remove)');
  }
  for (let i = 0; i < 25; i++) {
    await insert(c, 'path_test_results', { season_id: current.id, top_committee_id: pick(currentCommittees).id, created_at: new Date(now.getTime() - Math.floor(rand() * 30) * DAY) });
    count('path test results (kept on --remove)');
  }

  // --- media ---
  const album = await insert(c, 'media_albums', { title: 'Demo · Hack Night 2026', category: 'Hackathon', event_date: dayIn(-20), published: true, sort_order: 0 });
  for (let i = 0; i < 3; i++) {
    const item = await insert(c, 'media_items', { album_id: album.id, kind: 'photo', sort_order: i });
    await insert(c, 'media_blobs', { item_id: item.id, variant: 'full', mime: 'image/png', data: PNG, bytes: PNG.length });
    await insert(c, 'media_blobs', { item_id: item.id, variant: 'small', mime: 'image/png', data: PNG, bytes: PNG.length });
    count('media items');
  }
  await insert(c, 'media_items', { album_id: album.id, kind: 'video', sort_order: 3, video_provider: 'youtube', embed_url: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg', source_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
  const drafts = await insert(c, 'media_albums', { title: 'Demo · Unpublished drafts', category: 'Workshop', published: false, sort_order: 1 });
  await insert(c, 'media_items', { album_id: drafts.id, kind: 'video', sort_order: 0, video_provider: 'drive', embed_url: 'https://drive.google.com/file/d/demo/preview', source_url: 'https://drive.google.com/file/d/demo/view' });
  count('media albums', 2);
  count('media items', 2);

  // --- events ---
  const event = async (row) => {
    const e = await insert(c, 'events', { form: DEFAULT_FORM, partners: [], ...row });
    count('events');
    if (row.cover) await insert(c, 'event_covers', { event_id: e.id, mime: 'image/png', data: PNG, bytes: PNG.length });
    return e;
  };
  // remove the helper-only key
  const ev = async (row) => {
    const { cover, ...rest } = row;
    const e = await event(rest);
    if (cover) {
      await insert(c, 'event_covers', { event_id: e.id, mime: 'image/png', data: PNG, bytes: PNG.length });
      await c.query(`UPDATE events SET cover_version = 1 WHERE id = $1`, [e.id]);
    }
    return e;
  };
  let regN = 0;
  const register = async (e, who, status, extra = {}) => {
    regN++;
    const r = await insert(c, 'event_registrations', {
      event_id: e.id,
      name: who.name,
      email: who.email,
      answers: answersFor(regN, extra.answers ?? {}),
      status,
      ticket_code: code(),
      created_at: extra.at ?? new Date(e.created_at.getTime() + regN * 60_000),
      confirmed_at: status === 'confirmed' ? extra.at ?? e.created_at : null,
      cancelled_at: status === 'cancelled' ? new Date() : null,
      checked_in_at: extra.checkedIn ?? null,
      reminder_sent_at: extra.reminded ?? null,
      cancel_notice_sent_at: extra.noticed ?? null,
      interview_nudge_sent_at: extra.nudged ?? null,
    });
    count('event registrations');
    return r;
  };
  const guest = (i) => ({ name: nextName(), email: email(`guest${i}`) });

  // 1. Past workshop: check-ins, attendance points, linked album, cover.
  const past = await ev({ title: 'Demo · Git & GitHub Workshop', category: 'Workshop', description: 'Hands-on Git for beginners.', venue: 'Lab 3', starts_at: cairo(dayIn(-20), '11:00'), ends_at: cairo(dayIn(-20), '14:00'), capacity: 30, published: true, media_album_id: album.id, highlight: 'Everyone pushed their first pull request', partners: ['GitHub Campus'], cover: true, created_at: new Date(now.getTime() - 30 * DAY) });
  const pastAttendees = [];
  for (const [i, m] of members.slice(0, 10).entries()) {
    const checked = i < 7 ? cairo(dayIn(-20), '11:05') : null;
    await register(past, m, 'confirmed', { checkedIn: checked, reminded: new Date(now.getTime() - 21 * DAY) });
    if (checked) pastAttendees.push(m);
  }
  for (let i = 1; i <= 4; i++) await register(past, guest(i), 'confirmed', { checkedIn: i < 3 ? cairo(dayIn(-20), '11:10') : null });
  await register(past, guest(5), 'cancelled');

  // 2. Upcoming, full, with a waiting list and a custom form.
  const full = await ev({
    title: 'Demo · Flutter Bootcamp', category: 'Workshop', description: 'Three hours of Flutter.', venue: 'Main Hall', starts_at: cairo(dayIn(5), '12:00'), ends_at: cairo(dayIn(5), '15:00'), capacity: 8, published: true, registration_deadline: cairo(dayIn(4), '23:59'), cover: true,
    form: [...DEFAULT_FORM, { id: 'level', type: 'choice', title: 'Your Flutter level', required: true, options: ['Beginner', 'Intermediate', 'Advanced'] }, { id: 'topics', type: 'checkboxes', title: 'Topics you want covered', required: false, options: ['State management', 'Animations', 'Firebase'] }],
    created_at: new Date(now.getTime() - 6 * DAY),
  });
  for (let i = 0; i < 8; i++) await register(full, i < 4 ? members[i + 4] : guest(10 + i), 'confirmed', { answers: { level: pick(['Beginner', 'Intermediate', 'Advanced']), topics: ['State management', 'Firebase'].slice(0, (i % 2) + 1) } });
  for (let i = 0; i < 3; i++) await register(full, guest(20 + i), 'waitlisted', { answers: { level: 'Beginner' } });
  await register(full, guest(23), 'cancelled', { answers: { level: 'Advanced' } });

  // 3. Happening now.
  const live = await ev({ title: 'Demo · Hack Night', category: 'Hackathon', description: 'Build something overnight.', venue: 'Innovation Hub', starts_at: new Date(now.getTime() - 3600_000), ends_at: new Date(now.getTime() + 5 * 3600_000), published: true, partners: ['Microsoft', 'Dotpy'], created_at: new Date(now.getTime() - 10 * DAY) });
  for (let i = 0; i < 6; i++) await register(live, i < 3 ? members[i + 8] : guest(30 + i), 'confirmed', { checkedIn: i % 2 === 0 ? new Date(now.getTime() - 50 * 60_000) : null, reminded: new Date(now.getTime() - DAY) });

  // 4. Draft, not published.
  await ev({ title: 'Demo · Cloud Day (draft)', category: 'Workshop', description: 'Still being planned.', venue: 'TBD', starts_at: cairo(dayIn(30), '10:00'), published: false, registration_open: false, created_at: now });

  // 5. Cancelled, notices sent.
  const cancelled = await ev({ title: 'Demo · Robotics Talk', category: 'Talk', description: 'Cancelled: the speaker is ill.', venue: 'Room 12', starts_at: cairo(dayIn(10), '13:00'), published: true, registration_open: false, cancelled_at: new Date(now.getTime() - DAY), created_at: new Date(now.getTime() - 8 * DAY) });
  for (let i = 0; i < 4; i++) await register(cancelled, guest(40 + i), 'confirmed', { noticed: new Date(now.getTime() - DAY) });

  // 6. Member recruitment (current season): 3 interview days, parallel panels, blocks, one interview per candidate.
  const recruitForm = [...DEFAULT_FORM, { id: 'why', type: 'paragraph', title: 'Why do you want to join MSP?', required: true }, { id: 'cv', type: 'link', title: 'CV link', required: false }];
  const days = [dayIn(6), dayIn(7), dayIn(8)];
  const rec = await ev({ title: 'Demo · Member Recruitment 2027', category: 'Recruitment', description: 'Apply to one or more committees and book your interviews.', venue: 'Building A, 2nd floor', starts_at: cairo(days[0], '09:30'), ends_at: cairo(days[2], '16:00'), registration_deadline: cairo(dayIn(4), '23:59'), published: true, form: recruitForm, cover: true, created_at: new Date(now.getTime() - 5 * DAY) });
  const be = byName(currentCommittees, 'Back End') ?? currentCommittees[0];
  const fe = byName(currentCommittees, 'Front End & UI/UX') ?? currentCommittees[1];
  const media = byName(currentCommittees, 'Media') ?? currentCommittees[2];
  await insert(c, 'interview_schedules', { event_id: rec.id, season_id: current.id, days, day_start: '10:00', day_end: '15:00', slot_minutes: 20, panels: { [be.id]: 2, [fe.id]: 2 }, open: true });
  count('interview schedules');
  for (const d of days) {
    await insert(c, 'interview_blocks', { event_id: rec.id, committee_id: null, starts_at: cairo(d, '13:00') }); // lunch for everyone
    await insert(c, 'interview_blocks', { event_id: rec.id, committee_id: null, starts_at: cairo(d, '13:20') });
    count('interview blocks', 2);
  }
  for (const t of ['10:00', '10:20']) {
    await insert(c, 'interview_blocks', { event_id: rec.id, committee_id: media.id, starts_at: cairo(days[0], t) }); // Media's head is in a lecture
    count('interview blocks');
  }
  const slotsOf = (d) => Array.from({ length: 15 }, (_, i) => addMin(cairo(d, '10:00'), i * 20)).filter((s) => {
    const t = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' }).format(s);
    return t !== '13:00' && t !== '13:20';
  });
  const used = new Map(); // committeeId|ms → count
  const panels = (cid) => (cid === be.id || cid === fe.id ? 2 : 1);
  const book = async (r, cid, at, extra = {}) => {
    const k = `${cid}|${at.getTime()}`;
    used.set(k, (used.get(k) ?? 0) + 1);
    await insert(c, 'interview_bookings', { event_id: rec.id, registration_id: r.id, committee_id: cid, starts_at: at, reminder_sent_at: extra.reminded ?? null, created_at: extra.at ?? r.created_at, updated_at: extra.at ?? r.created_at });
    count('interview bookings');
  };
  const free = (cid, avoid) => {
    for (const d of days) for (const s of slotsOf(d)) {
      if (avoid.has(s.getTime())) continue;
      if (cid === media.id && d === days[0] && s < cairo(d, '10:40')) continue;
      if ((used.get(`${cid}|${s.getTime()}`) ?? 0) < panels(cid)) return s;
    }
    return null;
  };
  const whyText = ['I love building backends and want a team to learn with.', 'I design UIs as a hobby and want real projects.', 'I want to improve my communication skills.', 'My friends in MSP recommended it.'];
  for (let i = 0; i < 26; i++) {
    const who = i < 4 ? members[10 + i] : guest(100 + i);
    const status = i === 24 ? 'cancelled' : 'confirmed';
    const r = await register(rec, who, status, { answers: { why: whyText[i % whyText.length], ...(i % 3 === 0 ? { cv: `https://drive.google.com/file/d/cv${i}/view` } : {}) }, at: new Date(now.getTime() - (5 - i / 6) * DAY), nudged: i === 23 ? new Date(now.getTime() - DAY) : null });
    if (status !== 'confirmed' || i >= 22) continue; // 22, 23 never booked (23 was nudged), 24 cancelled
    const want = [be, fe, media, ...currentCommittees.filter((x) => ![be.id, fe.id, media.id].includes(x.id))];
    const n = 1; // one committee per candidate
    const avoid = new Set();
    for (let k = 0; k < n; k++) {
      const cm = want[(i + k * 3) % want.length];
      const at = free(cm.id, avoid);
      if (!at) continue;
      avoid.add(at.getTime());
      await book(r, cm.id, at);
    }
  }
  // A booking that no longer fits: 16:00 is after the day's end (needs moving).
  const late = await register(rec, guest(140), 'confirmed', { answers: { why: 'Booked before the hours changed.' } });
  await book(late, be.id, cairo(days[1], '16:00'));
  // Two people in a one-panel slot (panels were reduced): one needs moving.
  const crowd = cairo(days[2], '14:40');
  for (let i = 0; i < 2; i++) {
    const r = await register(rec, guest(141 + i), 'confirmed', { answers: { why: 'Same time as someone else.' } });
    await book(r, media.id, crowd, { at: new Date(now.getTime() - (2 - i) * 3600_000) });
  }
  // Someone filling in the form right now holds a place; an old hold expired.
  await insert(c, 'interview_holds', { event_id: rec.id, committee_id: fe.id, starts_at: cairo(days[1], '11:00'), token: randomBytes(24).toString('base64url'), expires_at: new Date(now.getTime() + 10 * 60_000) });
  await insert(c, 'interview_holds', { event_id: rec.id, committee_id: be.id, starts_at: cairo(days[1], '11:20'), token: randomBytes(24).toString('base64url'), expires_at: new Date(now.getTime() - 30 * 60_000) });
  count('interview holds', 2);

  // 7. Board recruitment for the incoming (draft) season: interviews from tomorrow (some locked < 24h).
  const bdays = [dayIn(1), dayIn(2)];
  const board = await ev({ title: 'Demo · Board Recruitment 2027', category: 'Recruitment', description: 'Heads and vice-heads for next season.', venue: 'Meeting Room 1', starts_at: cairo(bdays[0], '10:30'), ends_at: cairo(bdays[1], '15:00'), published: true, form: [...recruitForm, { id: 'position', type: 'choice', title: 'Which position?', required: true, options: ['Head', 'Vice-head'] }], created_at: new Date(now.getTime() - 9 * DAY) });
  await insert(c, 'interview_schedules', { event_id: board.id, season_id: demoSeason.id, days: bdays, day_start: '11:00', day_end: '14:00', slot_minutes: 30, panels: {}, open: true });
  count('interview schedules');
  const boardApplicants = [...(leadersOf.get(be.id) ?? []), ...members].slice(0, 4);
  for (let i = 0; i < 8; i++) {
    const r = await register(board, i < 4 ? boardApplicants[i] : guest(200 + i), 'confirmed', { answers: { why: 'I want to lead.', position: i % 2 ? 'Vice-head' : 'Head' } });
    const cm = demoCommittees[i % demoCommittees.length];
    const day = bdays[i % 2];
    const at = addMin(cairo(day, '11:00'), Math.floor(i / 2) * 30);
    await insert(c, 'interview_bookings', { event_id: board.id, registration_id: r.id, committee_id: cm.id, starts_at: at, reminder_sent_at: day === bdays[0] ? new Date(now.getTime() - 2 * 3600_000) : null });
    count('interview bookings');
  }

  // 8. Recruitment without a schedule yet (organisers set it up).
  await ev({ title: 'Demo · Summer Recruitment (no schedule yet)', category: 'Recruitment', description: 'Interview times coming soon.', venue: 'Main Hall', starts_at: cairo(dayIn(40), '10:00'), ends_at: cairo(dayIn(41), '16:00'), published: true, form: recruitForm, created_at: now });

  // --- points (current season) ---
  const cats = new Map((await c.query(`SELECT id, name, default_points, system_key FROM point_categories`)).rows.map((r) => [r.name, r]));
  const award = async (u, catName, by, extra = {}) => {
    const cat = cats.get(catName);
    await insert(c, 'point_awards', {
      season_id: current.id,
      user_id: u.id,
      category_id: cat?.id ?? null,
      points: extra.points ?? cat?.default_points ?? 5,
      reason: extra.reason ?? `${catName}`,
      source: extra.event ? 'event' : 'manual',
      event_id: extra.event ?? null,
      awarded_by: extra.event ? null : by.id,
      created_at: extra.at ?? new Date(now.getTime() - Math.floor(rand() * 40) * DAY),
      revoked_at: extra.revoked ? new Date(now.getTime() - DAY) : null,
      revoked_by: extra.revoked ? vp.id : null,
      revoke_reason: extra.revoked ? 'Given to the wrong person' : null,
    });
    count('point awards');
  };
  const reasons = { 'Task delivered': 'Delivered the weekly task on time', 'Session / workshop given': 'Gave a session to the committee', 'Event volunteering': 'Volunteered at the Git workshop', 'Extra effort': 'Stayed late to help set up', 'Missed deadline': 'Task was 3 days late', 'Unexcused absence': 'Missed the committee meeting' };
  const everyone = [...members, ...[...leadersOf.values()].flat()];
  for (const [i, u] of everyone.entries()) {
    const k = 1 + (i % 4);
    for (let j = 0; j < k; j++) {
      const name = pick(Object.keys(reasons));
      await award(u, name, j % 2 ? hrDirector : vp, { reason: reasons[name] });
    }
  }
  await award(members[0], 'Extra effort', hrDirector, { points: 50, reason: 'Accidental duplicate', revoked: true });
  await award(members[1], 'Task delivered', hrDirector, { reason: 'Wrong member', revoked: true });
  for (const m of pastAttendees) await award(m, 'Event attendance', null, { event: past.id, reason: `Attended ${past.title}`, at: cairo(dayIn(-20), '11:05') });

  return stats;
}

// ---------- main ----------

const c = await pool.connect();
try {
  await c.query('BEGIN');
  const already = (await c.query(`SELECT 1 FROM users WHERE email LIKE $1 LIMIT 1`, [`%@${DOMAIN}`])).rows.length > 0;
  if (args.has('--remove') || args.has('--reset')) {
    await remove(c);
    console.log('Removed the demo data.');
  } else if (already) {
    throw new Error('Demo data is already there. Use --reset to replace it or --remove to delete it.');
  }
  if (!args.has('--remove')) {
    const stats = await seedAll(c);
    console.log('Added demo data:');
    for (const [k, v] of Object.entries(stats)) console.log(`  ${String(v).padStart(4)}  ${k}`);
    console.log(`\nDemo accounts: *@${DOMAIN}, password ${PASSWORD}`);
  }
  await c.query('COMMIT');
} catch (e) {
  await c.query('ROLLBACK');
  console.error('Nothing was changed:', e.message);
  process.exitCode = 1;
} finally {
  c.release();
  await pool.end();
}
