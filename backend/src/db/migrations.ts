/**
 * Database migrations, applied in order at startup and recorded in
 * `schema_migrations`. Kept as plain SQL in code so they are always bundled
 * with the app (no migration files to ship).
 *
 * Never edit a migration that has been deployed. Add a new one instead.
 */
export const migrations: { id: string; sql: string }[] = [
  {
    id: '001_init',
    sql: `
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  token_version integer NOT NULL DEFAULT 0,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '',
  is_system boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE role_permissions (
  role_id uuid NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission text NOT NULL,
  PRIMARY KEY (role_id, permission)
);

CREATE TABLE user_roles (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, role_id)
);
CREATE INDEX user_roles_role_idx ON user_roles(role_id);

CREATE TABLE account_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  email text NOT NULL,
  name text NOT NULL DEFAULT '',
  role_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE contact_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE subscribers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
`,
  },
  {
    id: '002_profiles',
    sql: `
ALTER TABLE users ADD COLUMN phone text;
ALTER TABLE users ADD COLUMN birthday date;
ALTER TABLE users ADD COLUMN gender text;
ALTER TABLE users ADD COLUMN linkedin_url text;
ALTER TABLE users ADD COLUMN facebook_url text;
ALTER TABLE users ADD COLUMN portfolio_url text;
ALTER TABLE users ADD COLUMN avatar_version integer NOT NULL DEFAULT 0;

CREATE TABLE user_avatars (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mime text NOT NULL,
  data bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
`,
  },
  {
    id: '003_seasons',
    sql: `
CREATE TABLE seasons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number integer NOT NULL UNIQUE,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX seasons_one_current ON seasons ((status)) WHERE status = 'current';

CREATE TABLE hierarchy_positions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  parent_id uuid REFERENCES hierarchy_positions(id) ON DELETE CASCADE,
  title text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hierarchy_positions_season_idx ON hierarchy_positions(season_id);

CREATE TABLE hierarchy_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  position_id uuid NOT NULL REFERENCES hierarchy_positions(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  legacy_name text,
  legacy_image text,
  legacy_linkedin text,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (user_id IS NOT NULL OR legacy_name IS NOT NULL)
);
CREATE INDEX hierarchy_members_position_idx ON hierarchy_members(position_id);
CREATE UNIQUE INDEX hierarchy_members_unique_user ON hierarchy_members(position_id, user_id);

INSERT INTO seasons (id, number, name, status, published_at) VALUES
  ('00000000-0000-4000-8000-000000000026', 26, 'Season 26', 'archived', now());

INSERT INTO hierarchy_positions (id, season_id, parent_id, title, sort_order) VALUES
  ('00000000-0000-4000-8026-000000000001', '00000000-0000-4000-8000-000000000026', NULL, 'President', 0),
  ('00000000-0000-4000-8026-000000000002', '00000000-0000-4000-8000-000000000026', '00000000-0000-4000-8026-000000000001', 'General Vice President', 0),
  ('00000000-0000-4000-8026-000000000003', '00000000-0000-4000-8000-000000000026', '00000000-0000-4000-8026-000000000002', 'Vice President Technical', 0),
  ('00000000-0000-4000-8026-000000000004', '00000000-0000-4000-8000-000000000026', '00000000-0000-4000-8026-000000000002', 'Vice President Non-Technical', 1),
  ('00000000-0000-4000-8026-000000000005', '00000000-0000-4000-8000-000000000026', '00000000-0000-4000-8026-000000000003', 'Technical Director', 0),
  ('00000000-0000-4000-8026-000000000006', '00000000-0000-4000-8000-000000000026', '00000000-0000-4000-8026-000000000004', 'Non-Technical Director', 0);

INSERT INTO hierarchy_members (position_id, legacy_name, legacy_image, legacy_linkedin, sort_order) VALUES
  ('00000000-0000-4000-8026-000000000001', 'Youssif Saad', '/images/team/youssef.jpeg', 'https://www.linkedin.com/in/youssifsaad', 0),
  ('00000000-0000-4000-8026-000000000002', 'Ahmed Essam', '/images/team/ahmed.jpeg', NULL, 0),
  ('00000000-0000-4000-8026-000000000002', 'Seif Eldeen', '/images/team/seif.jpeg', 'https://www.linkedin.com/in/seifeldeen-magdy-858b0627b', 1),
  ('00000000-0000-4000-8026-000000000003', 'Zeyad Hossam', '/images/team/zeyad.jpeg', 'https://www.linkedin.com/in/zeyad-hossameldin', 0),
  ('00000000-0000-4000-8026-000000000004', 'Amall Khaled', '/images/team/amall.jpeg', 'https://www.linkedin.com/in/amall-khaled-86a945239', 0),
  ('00000000-0000-4000-8026-000000000005', 'Abdelrahman Nader', '/images/team/nader.jpeg', 'https://www.linkedin.com/in/abdulrahman-nader', 0),
  ('00000000-0000-4000-8026-000000000005', 'Malak Hany', '/images/team/malk.jpeg', 'https://www.linkedin.com/in/mallakhanyy', 1),
  ('00000000-0000-4000-8026-000000000006', 'Rawan Aziz', '/images/team/rawan.jpeg', 'https://www.linkedin.com/in/rawan-aziz-6ba807329', 0),
  ('00000000-0000-4000-8026-000000000006', 'Haneen Borhan', '/images/team/hanen.jpeg', 'https://www.linkedin.com/in/haneen-borhan-736a22363', 1);
`,
  },
  {
    id: '004_media',
    sql: `
CREATE TABLE media_albums (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  category text NOT NULL,
  event_date date,
  published boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE media_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  album_id uuid NOT NULL REFERENCES media_albums(id) ON DELETE CASCADE,
  kind text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  legacy_path text,
  video_provider text,
  embed_url text,
  thumbnail_url text,
  source_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind IN ('photo', 'video'))
);
CREATE INDEX media_items_album_idx ON media_items(album_id);

CREATE TABLE media_blobs (
  item_id uuid NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
  variant text NOT NULL,
  mime text NOT NULL,
  data bytea NOT NULL,
  bytes integer NOT NULL,
  PRIMARY KEY (item_id, variant),
  CHECK (variant IN ('full', 'small'))
);

INSERT INTO media_albums (id, title, category, published, sort_order) VALUES
  ('00000000-0000-4000-8a00-000000000000', 'Orientation Day 2025', 'Event', true, 0),
  ('00000000-0000-4000-8a00-000000000001', 'AI Catalyst 2025', 'Workshop', true, 1),
  ('00000000-0000-4000-8a00-000000000002', 'Problem Solving Competition 2025', 'Contest', true, 2),
  ('00000000-0000-4000-8a00-000000000003', 'Best Heads & Members 2025', 'Awards', true, 3);

INSERT INTO media_items (album_id, kind, sort_order, legacy_path) VALUES
  ('00000000-0000-4000-8a00-000000000000', 'photo', 0, '/images/events/orientation/1.jpg'),
  ('00000000-0000-4000-8a00-000000000000', 'photo', 1, '/images/events/orientation/2.jpg'),
  ('00000000-0000-4000-8a00-000000000000', 'photo', 2, '/images/events/orientation/3.jpg'),
  ('00000000-0000-4000-8a00-000000000000', 'photo', 3, '/images/events/orientation/4.jpg'),
  ('00000000-0000-4000-8a00-000000000000', 'photo', 4, '/images/events/orientation/5.jpg'),
  ('00000000-0000-4000-8a00-000000000000', 'photo', 5, '/images/events/orientation/6.jpg'),
  ('00000000-0000-4000-8a00-000000000000', 'photo', 6, '/images/events/orientation/7.jpg'),
  ('00000000-0000-4000-8a00-000000000000', 'photo', 7, '/images/events/orientation/8.jpg'),
  ('00000000-0000-4000-8a00-000000000000', 'photo', 8, '/images/events/orientation/9.jpg'),
  ('00000000-0000-4000-8a00-000000000000', 'photo', 9, '/images/events/orientation/10.jpg'),
  ('00000000-0000-4000-8a00-000000000000', 'photo', 10, '/images/events/orientation/11.jpg'),
  ('00000000-0000-4000-8a00-000000000000', 'photo', 11, '/images/events/orientation/12.jpg'),
  ('00000000-0000-4000-8a00-000000000001', 'photo', 0, '/images/events/ai/1.jpg'),
  ('00000000-0000-4000-8a00-000000000001', 'photo', 1, '/images/events/ai/2.jpg'),
  ('00000000-0000-4000-8a00-000000000001', 'photo', 2, '/images/events/ai/3.jpg'),
  ('00000000-0000-4000-8a00-000000000001', 'photo', 3, '/images/events/ai/4.jpg'),
  ('00000000-0000-4000-8a00-000000000001', 'photo', 4, '/images/events/ai/5.jpg'),
  ('00000000-0000-4000-8a00-000000000001', 'photo', 5, '/images/events/ai/6.jpg'),
  ('00000000-0000-4000-8a00-000000000001', 'photo', 6, '/images/events/ai/7.jpg'),
  ('00000000-0000-4000-8a00-000000000001', 'photo', 7, '/images/events/ai/8.jpg'),
  ('00000000-0000-4000-8a00-000000000002', 'photo', 0, '/images/events/problem/1.jpg'),
  ('00000000-0000-4000-8a00-000000000002', 'photo', 1, '/images/events/problem/2.jpg'),
  ('00000000-0000-4000-8a00-000000000002', 'photo', 2, '/images/events/problem/3.jpg'),
  ('00000000-0000-4000-8a00-000000000002', 'photo', 3, '/images/events/problem/4.jpg'),
  ('00000000-0000-4000-8a00-000000000002', 'photo', 4, '/images/events/problem/5.jpg'),
  ('00000000-0000-4000-8a00-000000000003', 'photo', 0, '/images/events/best/1.jpg'),
  ('00000000-0000-4000-8a00-000000000003', 'photo', 1, '/images/events/best/2.jpg'),
  ('00000000-0000-4000-8a00-000000000003', 'photo', 2, '/images/events/best/3.jpg'),
  ('00000000-0000-4000-8a00-000000000003', 'photo', 3, '/images/events/best/4.jpg'),
  ('00000000-0000-4000-8a00-000000000003', 'photo', 4, '/images/events/best/5.jpg'),
  ('00000000-0000-4000-8a00-000000000003', 'photo', 5, '/images/events/best/6.jpg'),
  ('00000000-0000-4000-8a00-000000000003', 'photo', 6, '/images/events/best/7.jpg'),
  ('00000000-0000-4000-8a00-000000000003', 'photo', 7, '/images/events/best/8.jpg'),
  ('00000000-0000-4000-8a00-000000000003', 'photo', 8, '/images/events/best/9.jpg'),
  ('00000000-0000-4000-8a00-000000000003', 'photo', 9, '/images/events/best/10.jpg'),
  ('00000000-0000-4000-8a00-000000000003', 'photo', 10, '/images/events/best/11.jpg'),
  ('00000000-0000-4000-8a00-000000000003', 'photo', 11, '/images/events/best/12.jpg');
`,
  },
  {
    id: '005_media_legacy_cleanup',
    sql: `
DELETE FROM media_items WHERE legacy_path IS NOT NULL;
`,
  },
  {
    id: '006_events',
    sql: `
CREATE TABLE events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  category text NOT NULL,
  description text NOT NULL DEFAULT '',
  venue text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  capacity integer,
  registration_open boolean NOT NULL DEFAULT true,
  registration_deadline timestamptz,
  published boolean NOT NULL DEFAULT false,
  cancelled_at timestamptz,
  media_album_id uuid REFERENCES media_albums(id) ON DELETE SET NULL,
  highlight text,
  partners jsonb NOT NULL DEFAULT '[]'::jsonb,
  manual_attendance integer,
  cover_version integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_starts_at_idx ON events(starts_at);

CREATE TABLE event_registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name text NOT NULL,
  email text NOT NULL,
  phone text NOT NULL,
  faculty text NOT NULL,
  year text NOT NULL,
  status text NOT NULL,
  ticket_code text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  checked_in_at timestamptz,
  reminder_sent_at timestamptz,
  CHECK (status IN ('confirmed', 'waitlisted', 'cancelled'))
);
CREATE INDEX event_registrations_event_idx ON event_registrations(event_id);
CREATE UNIQUE INDEX event_registrations_one_active ON event_registrations(event_id, email) WHERE status <> 'cancelled';

CREATE TABLE event_covers (
  event_id uuid PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  mime text NOT NULL,
  data bytea NOT NULL,
  bytes integer NOT NULL
);

INSERT INTO events (title, category, description, venue, starts_at, registration_open, published, highlight, partners, manual_attendance) VALUES
  ('Orientation Day 2025', 'Event', 'Welcoming the previous generation and introducing the Microsoft Student Partners community.', 'Capital University', '2025-06-23T10:00:00+03:00', false, true, 'Community Growth', '[]'::jsonb, NULL),
  ('Battery Tech with Schneider Electric 2025', 'Workshop', 'Exploring sustainable energy solutions and modern battery technologies with industry experts.', 'Capital University', '2025-07-17T10:00:00+03:00', false, true, 'Industry Certification', '["Schneider Electric"]'::jsonb, NULL),
  ('AI Catalyst with Dotpy 2025', 'Workshop', 'A high-impact event focused on accelerating AI adoption and hands-on machine learning innovation.', 'Capital University', '2025-08-22T10:00:00+03:00', false, true, '200+ Attendees', '["Dotpy"]'::jsonb, 200),
  ('Season Orientation 2026', 'Orientation', 'The official launch of our new season. Discover our tracks, meet the new board, and start your technical journey.', 'Main Hall, Capital University', '2026-03-01T10:00:00+02:00', false, true, NULL, '[]'::jsonb, NULL);
`,
  },
  {
    id: '007_event_cancel_notices',
    sql: `
ALTER TABLE event_registrations ADD COLUMN cancel_notice_sent_at timestamptz;
`,
  },
  {
    // Custom registration forms: the old fixed phone/faculty/year fields
    // become the default questions, and existing answers move with them.
    id: '008_event_forms',
    sql: `
ALTER TABLE events ADD COLUMN form jsonb NOT NULL DEFAULT '[{"id":"phone","type":"short","title":"Phone","required":true},{"id":"faculty","type":"short","title":"Faculty","required":true},{"id":"year","type":"short","title":"Academic year","required":true}]'::jsonb;
ALTER TABLE events ADD COLUMN removed_questions jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE event_registrations ADD COLUMN answers jsonb NOT NULL DEFAULT '{}'::jsonb;
UPDATE event_registrations SET answers = jsonb_build_object('phone', phone, 'faculty', faculty, 'year', year);
ALTER TABLE event_registrations DROP COLUMN phone, DROP COLUMN faculty, DROP COLUMN year;
`,
  },
  {
    // Committees per season. Today's committees become Season 26's; the
    // President copies the ones that continue into the new season.
    id: '009_committees',
    sql: `
CREATE TABLE committees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  name text NOT NULL,
  track text NOT NULL,
  icon text NOT NULL,
  description text NOT NULL DEFAULT '',
  tasks jsonb NOT NULL DEFAULT '[]'::jsonb,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX committees_season_name ON committees (season_id, lower(name));
CREATE INDEX committees_season_idx ON committees (season_id);
INSERT INTO committees (season_id, name, track, icon, description, tasks, sort_order)
SELECT v.* FROM (VALUES
  ('00000000-0000-4000-8000-000000000026'::uuid, 'AI & Data Science', 'technical', 'brain', 'Harnessing the power of data and machine learning to build intelligent systems.', '["Machine Learning Models", "Deep Learning", "Data Analysis", "Neural Networks"]'::jsonb, 0),
  ('00000000-0000-4000-8000-000000000026'::uuid, 'Front End & UI/UX', 'technical', 'layout', 'Designing and building responsive, high-performance user interfaces with seamless UX.', '["React.js Development", "UI/UX Design Principles", "Responsive Design", "API Integration"]'::jsonb, 1),
  ('00000000-0000-4000-8000-000000000026'::uuid, 'Back End', 'technical', 'database', 'Powering applications with secure server-side logic and scalable databases.', '["Server-side Logic", "Database Management", "API Security", "Microservices Architecture"]'::jsonb, 2),
  ('00000000-0000-4000-8000-000000000026'::uuid, 'Software Testing', 'technical', 'shield', 'Ensuring the highest software quality through automated and manual testing.', '["Unit & Integration Testing", "Bug Tracking", "Performance Testing", "QA Automation"]'::jsonb, 3),
  ('00000000-0000-4000-8000-000000000026'::uuid, 'Native Mobile (Swift/Kotlin)', 'technical', 'smartphone', 'Developing high-quality native iOS and Android apps using modern languages.', '["Swift (iOS Development)", "Kotlin (Android Development)", "Mobile Architecture", "Platform Integration"]'::jsonb, 4),
  ('00000000-0000-4000-8000-000000000026'::uuid, 'DevOps & Cloud', 'technical', 'cloud', 'Optimizing development lifecycles with cloud infrastructure and automation.', '["CI/CD Pipelines", "Docker & Kubernetes", "Cloud Infrastructure", "Automation Scripts"]'::jsonb, 5),
  ('00000000-0000-4000-8000-000000000026'::uuid, 'Network & Cyber Security', 'technical', 'lock', 'Securing digital infrastructures and defending against cyber threats.', '["Network Security", "Ethical Hacking", "Vulnerability Assessment", "Data Encryption"]'::jsonb, 6),
  ('00000000-0000-4000-8000-000000000026'::uuid, 'Problem Solving', 'technical', 'zap', 'Developing advanced algorithmic thinking and competitive programming skills.', '["Data Structures", "Competitive Programming", "Complex Algorithms", "Logical Reasoning"]'::jsonb, 7),
  ('00000000-0000-4000-8000-000000000026'::uuid, 'HR (Human Resources)', 'non_technical', 'users', 'Managing human capital and fostering a healthy organizational culture within MSP.', '["Recruitment & Onboarding", "Evaluation & Probation", "Attendance & Discipline", "Performance Reviews"]'::jsonb, 0),
  ('00000000-0000-4000-8000-000000000026'::uuid, 'PR (Public Relations)', 'non_technical', 'megaphone', 'Managing MSP’s reputation, official communication, and representing MSP professionally.', '["Image Management", "External Communication", "CSR Initiatives", "Internal Bonding Events"]'::jsonb, 1),
  ('00000000-0000-4000-8000-000000000026'::uuid, 'Marketing', 'non_technical', 'trending', 'Executing strategies to promote MSP’s brand and events, focusing on growth and engagement.', '["Campaign Strategies", "Event Promotion", "Audience Research", "Social Media Growth"]'::jsonb, 2),
  ('00000000-0000-4000-8000-000000000026'::uuid, 'Media', 'non_technical', 'video', 'Responsible for MSP’s visual identity and producing all visual and digital content.', '["Graphic Design", "Video Editing", "Photography Coverage", "Brand Consistency"]'::jsonb, 3),
  ('00000000-0000-4000-8000-000000000026'::uuid, 'Event Management', 'non_technical', 'calendar', 'Planning, organizing, and executing events from concept to professional completion.', '["Logistics & Venue", "On-ground Operations", "Committee Coordination", "Post-event Evaluation"]'::jsonb, 4),
  ('00000000-0000-4000-8000-000000000026'::uuid, 'BD (Business Development)', 'non_technical', 'briefcase', 'Growing MSP through strategic partnerships and securing financial or in-kind support.', '["Sponsors & Partners", "Negotiation & Deals", "Budget Planning", "Partner Relationships"]'::jsonb, 5)
) AS v(season_id, name, track, icon, description, tasks, sort_order)
WHERE EXISTS (SELECT 1 FROM seasons WHERE id = '00000000-0000-4000-8000-000000000026');
`,
  },
  {
    // Points: categories (presets) and the append-only ledger.
    id: '010_points',
    sql: `
CREATE TABLE point_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  default_points integer NOT NULL,
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  system_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (default_points BETWEEN -100 AND 100)
);
CREATE UNIQUE INDEX point_categories_name ON point_categories (lower(name));
INSERT INTO point_categories (name, default_points, sort_order, system_key) VALUES
  ('Task delivered', 10, 0, NULL),
  ('Session / workshop given', 20, 1, NULL),
  ('Event volunteering', 15, 2, NULL),
  ('Extra effort', 5, 3, NULL),
  ('Missed deadline', -5, 4, NULL),
  ('Unexcused absence', -10, 5, NULL),
  ('Event attendance', 5, 6, 'event_attendance');
CREATE TABLE point_awards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  committee_id uuid REFERENCES committees(id) ON DELETE SET NULL,
  category_id uuid REFERENCES point_categories(id) ON DELETE SET NULL,
  points integer NOT NULL,
  reason text NOT NULL,
  source text NOT NULL,
  event_id uuid REFERENCES events(id) ON DELETE SET NULL,
  awarded_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by uuid REFERENCES users(id) ON DELETE SET NULL,
  revoke_reason text,
  CHECK (points <> 0 AND points BETWEEN -100 AND 100),
  CHECK (source IN ('manual', 'event'))
);
CREATE INDEX point_awards_season_user ON point_awards (season_id, user_id);
CREATE UNIQUE INDEX point_awards_one_per_event ON point_awards (event_id, user_id) WHERE source = 'event';
`,
  },
  {
    // "Find your path": one test per season, and anonymous usage counts.
    // Seeds the suggested questions into every non-draft season that has
    // committees, linking points by committee name.
    id: '011_path_test',
    sql: `
CREATE TABLE path_tests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id uuid NOT NULL UNIQUE REFERENCES seasons(id) ON DELETE CASCADE,
  published boolean NOT NULL DEFAULT false,
  intro text NOT NULL DEFAULT '',
  questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE path_test_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  top_committee_id uuid REFERENCES committees(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX path_test_results_season_idx ON path_test_results (season_id);
WITH seed(r, q, qtext, a, atext, target, pts) AS (VALUES
  (1, 1, 'Which side of MSP pulls you in more?', 1, 'Building technology', 'track:technical', 1),
  (2, 1, 'Which side of MSP pulls you in more?', 2, 'People, communication and creativity', 'track:non_technical', 1),
  (3, 1, 'Which side of MSP pulls you in more?', 3, 'Both equally', NULL::text, NULL::int),
  (4, 2, 'It''s a free Saturday. What sounds best?', 1, 'Making a small app or website', 'Front End & UI/UX', 2),
  (5, 2, 'It''s a free Saturday. What sounds best?', 1, 'Making a small app or website', 'Native Mobile (Swift/Kotlin)', 2),
  (6, 2, 'It''s a free Saturday. What sounds best?', 1, 'Making a small app or website', 'Back End', 1),
  (7, 2, 'It''s a free Saturday. What sounds best?', 2, 'A puzzle or coding contest', 'Problem Solving', 3),
  (8, 2, 'It''s a free Saturday. What sounds best?', 2, 'A puzzle or coding contest', 'AI & Data Science', 1),
  (9, 2, 'It''s a free Saturday. What sounds best?', 3, 'Editing a video or designing a poster', 'Media', 3),
  (10, 2, 'It''s a free Saturday. What sounds best?', 3, 'Editing a video or designing a poster', 'Marketing', 1),
  (11, 2, 'It''s a free Saturday. What sounds best?', 4, 'Organising a trip for friends', 'Event Management', 3),
  (12, 2, 'It''s a free Saturday. What sounds best?', 4, 'Organising a trip for friends', 'HR (Human Resources)', 1),
  (13, 3, 'When you use an app, what do you notice first?', 1, 'How it looks and feels', 'Front End & UI/UX', 3),
  (14, 3, 'When you use an app, what do you notice first?', 1, 'How it looks and feels', 'Media', 1),
  (15, 3, 'When you use an app, what do you notice first?', 2, 'How fast and reliable it is', 'Back End', 2),
  (16, 3, 'When you use an app, what do you notice first?', 2, 'How fast and reliable it is', 'DevOps & Cloud', 2),
  (17, 3, 'When you use an app, what do you notice first?', 3, 'Bugs and things that break', 'Software Testing', 3),
  (18, 3, 'When you use an app, what do you notice first?', 3, 'Bugs and things that break', 'Network & Cyber Security', 1),
  (19, 3, 'When you use an app, what do you notice first?', 4, 'Whether my data is safe', 'Network & Cyber Security', 3),
  (20, 4, 'Which school subject did you enjoy most?', 1, 'Maths or statistics', 'AI & Data Science', 3),
  (21, 4, 'Which school subject did you enjoy most?', 1, 'Maths or statistics', 'Problem Solving', 2),
  (22, 4, 'Which school subject did you enjoy most?', 2, 'Art or design', 'Front End & UI/UX', 2),
  (23, 4, 'Which school subject did you enjoy most?', 2, 'Art or design', 'Media', 2),
  (24, 4, 'Which school subject did you enjoy most?', 3, 'Languages or writing', 'PR (Public Relations)', 3),
  (25, 4, 'Which school subject did you enjoy most?', 3, 'Languages or writing', 'Marketing', 1),
  (26, 4, 'Which school subject did you enjoy most?', 4, 'Business or economics', 'BD (Business Development)', 3),
  (27, 4, 'Which school subject did you enjoy most?', 4, 'Business or economics', 'Marketing', 1),
  (28, 5, 'In a group project, you''re usually the one who…', 1, 'Keeps everyone on track and motivated', 'HR (Human Resources)', 3),
  (29, 5, 'In a group project, you''re usually the one who…', 1, 'Keeps everyone on track and motivated', 'Event Management', 1),
  (30, 5, 'In a group project, you''re usually the one who…', 2, 'Presents the work', 'PR (Public Relations)', 3),
  (31, 5, 'In a group project, you''re usually the one who…', 2, 'Presents the work', 'BD (Business Development)', 1),
  (32, 5, 'In a group project, you''re usually the one who…', 3, 'Does the hardest technical part', 'Back End', 2),
  (33, 5, 'In a group project, you''re usually the one who…', 3, 'Does the hardest technical part', 'Problem Solving', 1),
  (34, 5, 'In a group project, you''re usually the one who…', 3, 'Does the hardest technical part', 'AI & Data Science', 1),
  (35, 5, 'In a group project, you''re usually the one who…', 4, 'Checks everything before it''s handed in', 'Software Testing', 3),
  (36, 6, 'Which would you most like to build?', 1, 'Something that predicts the future from data', 'AI & Data Science', 3),
  (37, 6, 'Which would you most like to build?', 2, 'A phone app', 'Native Mobile (Swift/Kotlin)', 3),
  (38, 6, 'Which would you most like to build?', 3, 'A system serving millions of users', 'Back End', 2),
  (39, 6, 'Which would you most like to build?', 3, 'A system serving millions of users', 'DevOps & Cloud', 2),
  (40, 6, 'Which would you most like to build?', 4, 'A beautiful website', 'Front End & UI/UX', 3),
  (41, 7, 'Something breaks at 2 a.m. Your first move?', 1, 'Find out exactly how it broke', 'Software Testing', 2),
  (42, 7, 'Something breaks at 2 a.m. Your first move?', 1, 'Find out exactly how it broke', 'Network & Cyber Security', 1),
  (43, 7, 'Something breaks at 2 a.m. Your first move?', 1, 'Find out exactly how it broke', 'DevOps & Cloud', 1),
  (44, 7, 'Something breaks at 2 a.m. Your first move?', 2, 'Make sure it can never happen again', 'DevOps & Cloud', 3),
  (45, 7, 'Something breaks at 2 a.m. Your first move?', 3, 'Check whether someone broke in', 'Network & Cyber Security', 3),
  (46, 7, 'Something breaks at 2 a.m. Your first move?', 4, 'Keep everyone calm while the experts fix it', 'HR (Human Resources)', 2),
  (47, 7, 'Something breaks at 2 a.m. Your first move?', 4, 'Keep everyone calm while the experts fix it', 'PR (Public Relations)', 1),
  (48, 8, 'Which job title sounds coolest?', 1, 'Data scientist', 'AI & Data Science', 3),
  (49, 8, 'Which job title sounds coolest?', 2, 'Ethical hacker', 'Network & Cyber Security', 3),
  (50, 8, 'Which job title sounds coolest?', 3, 'Cloud engineer', 'DevOps & Cloud', 3),
  (51, 8, 'Which job title sounds coolest?', 4, 'Brand manager', 'Marketing', 3),
  (52, 9, 'MSP is running an event. Which part do you take?', 1, 'Planning the schedule and venue', 'Event Management', 3),
  (53, 9, 'MSP is running an event. Which part do you take?', 2, 'Finding sponsors', 'BD (Business Development)', 3),
  (54, 9, 'MSP is running an event. Which part do you take?', 3, 'Promoting it online', 'Marketing', 3),
  (55, 9, 'MSP is running an event. Which part do you take?', 4, 'Filming and photographing it', 'Media', 3),
  (56, 10, 'How do you like to work?', 1, 'Alone, deep in a hard problem', 'Problem Solving', 2),
  (57, 10, 'How do you like to work?', 1, 'Alone, deep in a hard problem', 'AI & Data Science', 1),
  (58, 10, 'How do you like to work?', 1, 'Alone, deep in a hard problem', 'Back End', 1),
  (59, 10, 'How do you like to work?', 2, 'With lots of people, talking things through', 'PR (Public Relations)', 2),
  (60, 10, 'How do you like to work?', 2, 'With lots of people, talking things through', 'HR (Human Resources)', 1),
  (61, 10, 'How do you like to work?', 2, 'With lots of people, talking things through', 'BD (Business Development)', 1),
  (62, 10, 'How do you like to work?', 3, 'Hands-on, making something people can see', 'Front End & UI/UX', 2),
  (63, 10, 'How do you like to work?', 3, 'Hands-on, making something people can see', 'Media', 2),
  (64, 10, 'How do you like to work?', 4, 'Carefully, step by step, with checklists', 'Software Testing', 2),
  (65, 10, 'How do you like to work?', 4, 'Carefully, step by step, with checklists', 'DevOps & Cloud', 1),
  (66, 10, 'How do you like to work?', 4, 'Carefully, step by step, with checklists', 'Event Management', 1),
  (67, 11, 'Which feels most satisfying?', 1, 'My solution passes every test first time', 'Problem Solving', 2),
  (68, 11, 'Which feels most satisfying?', 1, 'My solution passes every test first time', 'Software Testing', 1),
  (69, 11, 'Which feels most satisfying?', 2, 'People love how something looks', 'Front End & UI/UX', 2),
  (70, 11, 'Which feels most satisfying?', 2, 'People love how something looks', 'Media', 1),
  (71, 11, 'Which feels most satisfying?', 2, 'People love how something looks', 'Marketing', 1),
  (72, 11, 'Which feels most satisfying?', 3, 'Closing a deal or partnership', 'BD (Business Development)', 3),
  (73, 11, 'Which feels most satisfying?', 4, 'A new member feels welcome because of me', 'HR (Human Resources)', 3),
  (74, 12, 'Which question about phones interests you most?', 1, 'How apps are built for iPhone and Android', 'Native Mobile (Swift/Kotlin)', 3),
  (75, 12, 'Which question about phones interests you most?', 2, 'How apps talk to servers', 'Back End', 3),
  (76, 12, 'Which question about phones interests you most?', 3, 'How phones get hacked and protected', 'Network & Cyber Security', 3),
  (77, 12, 'Which question about phones interests you most?', 4, 'How an app goes viral', 'Marketing', 2),
  (78, 12, 'Which question about phones interests you most?', 4, 'How an app goes viral', 'PR (Public Relations)', 1),
  (79, 13, 'What would you rather learn next?', 1, 'Python and machine learning', 'AI & Data Science', 3),
  (80, 13, 'What would you rather learn next?', 2, 'Algorithms and data structures', 'Problem Solving', 3),
  (81, 13, 'What would you rather learn next?', 3, 'Linux, Docker and the cloud', 'DevOps & Cloud', 3),
  (82, 13, 'What would you rather learn next?', 3, 'Linux, Docker and the cloud', 'Network & Cyber Security', 1),
  (83, 13, 'What would you rather learn next?', 4, 'Swift or Kotlin', 'Native Mobile (Swift/Kotlin)', 3),
  (84, 14, 'Talking to people you don''t know is…', 1, 'Fun, I''ll start the conversation', 'PR (Public Relations)', 2),
  (85, 14, 'Talking to people you don''t know is…', 1, 'Fun, I''ll start the conversation', 'BD (Business Development)', 2),
  (86, 14, 'Talking to people you don''t know is…', 2, 'Fine when I''m helping them', 'HR (Human Resources)', 2),
  (87, 14, 'Talking to people you don''t know is…', 2, 'Fine when I''m helping them', 'Event Management', 1),
  (88, 14, 'Talking to people you don''t know is…', 3, 'Easier when I can show something I made', 'Media', 2),
  (89, 14, 'Talking to people you don''t know is…', 3, 'Easier when I can show something I made', 'Front End & UI/UX', 1),
  (90, 14, 'Talking to people you don''t know is…', 4, 'Not my thing, give me a problem to solve', 'Problem Solving', 1),
  (91, 14, 'Talking to people you don''t know is…', 4, 'Not my thing, give me a problem to solve', 'Back End', 1),
  (92, 14, 'Talking to people you don''t know is…', 4, 'Not my thing, give me a problem to solve', 'AI & Data Science', 1),
  (93, 14, 'Talking to people you don''t know is…', 4, 'Not my thing, give me a problem to solve', 'Network & Cyber Security', 1)
),
targets AS (
  SELECT s.id AS season_id FROM seasons s
  WHERE s.status <> 'draft'
    AND EXISTS (SELECT 1 FROM committees c WHERE c.season_id = s.id)
),
qids AS (
  SELECT t.season_id, d.q, d.qtext, gen_random_uuid() AS qid
  FROM targets t CROSS JOIN (SELECT DISTINCT q, qtext FROM seed) d
),
aids AS (
  SELECT t.season_id, d.q, d.a, d.atext, gen_random_uuid() AS aid
  FROM targets t CROSS JOIN (SELECT DISTINCT q, a, atext FROM seed) d
),
pts AS (
  SELECT t.season_id, s.q, s.a, s.r, c.sort_order, c.id AS committee_id, s.pts
  FROM targets t
  JOIN seed s ON s.target IS NOT NULL
  JOIN committees c ON c.season_id = t.season_id
    AND (lower(c.name) = lower(s.target) OR s.target = 'track:' || c.track)
),
answers AS (
  SELECT a.season_id, a.q, jsonb_agg(jsonb_build_object(
    'id', a.aid,
    'text', a.atext,
    'points', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('committeeId', p.committee_id, 'points', p.pts) ORDER BY p.r, p.sort_order)
      FROM pts p WHERE p.season_id = a.season_id AND p.q = a.q AND p.a = a.a
    ), '[]'::jsonb)
  ) ORDER BY a.a) AS answers
  FROM aids a GROUP BY a.season_id, a.q
),
questions AS (
  SELECT q.season_id, jsonb_agg(jsonb_build_object('id', q.qid, 'text', q.qtext, 'answers', an.answers) ORDER BY q.q) AS questions
  FROM qids q JOIN answers an ON an.season_id = q.season_id AND an.q = q.q
  GROUP BY q.season_id
),
matched AS (
  SELECT t.season_id, NOT EXISTS (
    SELECT 1 FROM seed s
    WHERE s.target IS NOT NULL AND s.target NOT LIKE 'track:%'
      AND NOT EXISTS (SELECT 1 FROM committees c WHERE c.season_id = t.season_id AND lower(c.name) = lower(s.target))
  ) AS ok
  FROM targets t
)
INSERT INTO path_tests (season_id, published, intro, questions)
SELECT qs.season_id, m.ok, 'Answer 14 quick questions about what you enjoy, and we''ll suggest the MSP paths that fit you best.', qs.questions
FROM questions qs JOIN matched m ON m.season_id = qs.season_id;
`,
  },
  {
    // Interview booking for Recruitment events, and committee leaders.
    id: '012_interviews',
    sql: `
CREATE TABLE committee_leaders (
  committee_id uuid NOT NULL REFERENCES committees(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (committee_id, user_id),
  CHECK (role IN ('head', 'vice'))
);
CREATE UNIQUE INDEX committee_leaders_one_head ON committee_leaders (committee_id) WHERE role = 'head';
CREATE TABLE interview_schedules (
  event_id uuid PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  season_id uuid NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  days jsonb NOT NULL,
  day_start text NOT NULL,
  day_end text NOT NULL,
  slot_minutes integer NOT NULL,
  panels jsonb NOT NULL DEFAULT '{}'::jsonb,
  open boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE interview_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  committee_id uuid REFERENCES committees(id) ON DELETE CASCADE,
  starts_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX interview_blocks_committee ON interview_blocks (event_id, committee_id, starts_at) WHERE committee_id IS NOT NULL;
CREATE UNIQUE INDEX interview_blocks_all ON interview_blocks (event_id, starts_at) WHERE committee_id IS NULL;
CREATE TABLE interview_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  registration_id uuid NOT NULL REFERENCES event_registrations(id) ON DELETE CASCADE,
  committee_id uuid NOT NULL REFERENCES committees(id) ON DELETE CASCADE,
  starts_at timestamptz NOT NULL,
  reminder_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX interview_bookings_one_per_committee ON interview_bookings (registration_id, committee_id);
CREATE INDEX interview_bookings_event_time ON interview_bookings (event_id, starts_at);
CREATE TABLE interview_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  committee_id uuid NOT NULL REFERENCES committees(id) ON DELETE CASCADE,
  starts_at timestamptz NOT NULL,
  token text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX interview_holds_one_per_committee ON interview_holds (event_id, committee_id, token);
ALTER TABLE event_registrations ADD COLUMN interview_nudge_sent_at timestamptz;
`,
  },
  {
    id: '013_board_calendar',
    sql: `
CREATE TABLE board_calendar_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  audience text NOT NULL CHECK (audience IN ('high_board', 'board', 'both')),
  category text NOT NULL DEFAULT 'meeting' CHECK (category IN ('meeting', 'event', 'deadline', 'other')),
  color text NOT NULL DEFAULT 'blue',
  location text NOT NULL DEFAULT '',
  all_day boolean NOT NULL DEFAULT false,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX board_calendar_events_range_idx ON board_calendar_events (starts_at, ends_at);
`,
  },
  {
    id: '014_rate_limits',
    sql: `
CREATE TABLE rate_limits (
  key text PRIMARY KEY,
  hits integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX rate_limits_expires_idx ON rate_limits (expires_at);
`,
  },
  {
    id: '015_interview_hold_holder',
    sql: `
ALTER TABLE interview_holds ADD COLUMN holder text;
CREATE INDEX interview_holds_holder_idx ON interview_holds (event_id, holder);
`,
  },
  {
    id: '016_role_calendar_audience',
    sql: `
ALTER TABLE roles ADD COLUMN calendar_audience text UNIQUE CHECK (calendar_audience IN ('high_board', 'board'));
UPDATE roles SET calendar_audience = 'high_board' WHERE name = 'High Board' AND NOT is_system;
UPDATE roles SET calendar_audience = 'board' WHERE name = 'Board' AND NOT is_system;
`,
  },
  {
    id: '017_mail_and_venue_map',
    sql: `
ALTER TABLE events ADD COLUMN venue_map_url text;

CREATE TABLE email_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  subject text NOT NULL,
  heading text NOT NULL,
  body text NOT NULL,
  button_label text,
  button_url text,
  audience_type text NOT NULL CHECK (audience_type IN ('event', 'subscribers', 'members', 'custom')),
  event_id uuid REFERENCES events(id) ON DELETE SET NULL,
  include_ticket_qr boolean NOT NULL DEFAULT false,
  filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'completed', 'partial')),
  total_count integer NOT NULL DEFAULT 0,
  sent_count integer NOT NULL DEFAULT 0,
  failed_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE TABLE email_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES email_campaigns(id) ON DELETE CASCADE,
  email text NOT NULL,
  name text NOT NULL DEFAULT '',
  registration_id uuid REFERENCES event_registrations(id) ON DELETE SET NULL,
  vars jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  error text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX email_deliveries_campaign_status_idx ON email_deliveries (campaign_id, status);
`,
  },
];
