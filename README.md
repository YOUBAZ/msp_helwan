# msp_helwan

Website and member system of **MSP Tech Club - Capital University**: a **Next.js** frontend + **NestJS** API (originally rebuilt from https://msp-helwan-university.web.app).

| Folder | What | Port |
| --- | --- | --- |
| `frontend/` | Next.js 15 (App Router, Tailwind v4). Pages: `/`, `/committees`, `/team`, `/media`, `/events`, `/login`, `/dashboard` | 3001 |
| `backend/` | NestJS 11 API under `/api`: contact form, newsletter, board login (JWT), admin inbox | 4001 |

## Run locally

```bash
# API
cd backend
cp .env.example .env        # then fill JWT_SECRET and BOARD_ACCOUNTS (see below)
npm install
npm run start:dev           # http://localhost:4001/api/health

# Website (second terminal)
cd frontend
npm install
npm run dev                 # http://localhost:3001
```

Set `NEXT_PUBLIC_API_URL` in `frontend/.env.local` if the API isn't at `http://localhost:4001/api`.

### Accounts, roles and permissions

Accounts are **invite-only**. The very first President comes from `BOARD_ACCOUNTS`
(used only while the database has no users):

```bash
cd backend
npm run hash-password        # asks for the password (hidden) and prints its hash
# in .env:  BOARD_ACCOUNTS=you@example.com:<hash>
```

Then, in the dashboard (`/login` → `/dashboard`):
- **Members**: invite people (name, email, roles) and send them the link. They choose a password at `/set-password/...`. Also: change roles, disable accounts, create password-reset links.
- **Roles**: the President creates roles, ticks permissions, and assigns people. Default roles: President (all permissions, protected), High Board, Board, Member.
- Rules enforced by the API: nobody can grant permissions they don't have, only a President can appoint a President, and the club always keeps at least one active President.

Add new permissions in `backend/src/access/permissions.ts` and protect routes with `@Auth('your.permission')`.

## Where to edit content

- Contact info & social links: `frontend/src/data/site.ts` (the WhatsApp number is still the original site's placeholder)
- Committees: `frontend/src/data/committees.ts`
- Board members: `frontend/src/data/team.ts` (photos in `frontend/public/images/team/`)
- Events: **Dashboard → Events**. Media albums, photos and videos: **Dashboard → Media**

## Database

PostgreSQL via Drizzle ORM (`backend/src/db/`). Migrations live in `backend/src/db/migrations.ts` and run automatically when the backend starts.

| Where | Database | How to view the tables |
| --- | --- | --- |
| Production | Neon (`DATABASE_URL` in Vercel) | console.neon.tech → your project → **Tables** / **SQL Editor** |
| Local (recommended) | PostgreSQL in Docker | pgAdmin at http://localhost:5050 |
| Local (no Docker) | Built-in PGlite in `backend/data/pglite` (when `DATABASE_URL` is empty) | not viewable while the backend runs |

### Local PostgreSQL + pgAdmin (Docker)

```bash
docker compose up -d      # in the project root: PostgreSQL (5433), pgAdmin (5050), Mailpit (8025)
```

`backend/.env` then uses `DATABASE_URL=postgres://msp:msp_local_dev@localhost:5433/msp_helwan`.

In pgAdmin (http://localhost:5050): expand **Servers → MSP Helwan (local)**, enter the password `msp_local_dev` once (tick "Save password"), then open
**Databases → msp_helwan → Schemas → public → Tables**. Right-click a table → **View/Edit Data → All Rows**.

`docker compose stop` stops both (data is kept). `docker compose down -v` deletes the local database completely.

## Email

The backend sends email over SMTP: invitations, password resets ("Forgot?" on the login page) and a notification to the club inbox for every contact-form message (reply directly to answer the sender). If `SMTP_HOST` is empty, email is off and links are shown on screen to copy instead.

| Where | Settings |
| --- | --- |
| Local | `docker compose up -d` starts **Mailpit**; every email lands at http://localhost:8025 (nothing is really sent). `SMTP_HOST=localhost`, `SMTP_PORT=1025` |
| Production (Gmail) | Turn on 2-Step Verification for the club Gmail, create an **App Password** at myaccount.google.com/apppasswords, then set `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_USER=<the gmail>`, `SMTP_PASS=<16-letter app password>` |

Optional: `MAIL_FROM` (sender name/address) and `CONTACT_NOTIFY_TO` (inbox for contact-form alerts; defaults to `SMTP_USER`).

The connection to the mail server is always encrypted: from the start on port 465, and on any other port (587...) the backend refuses to send the password or any email unless the server switches to encryption first. Local servers (`localhost`, Mailpit) are exempt; for another server without encryption, set `SMTP_REQUIRE_TLS=false`.

## Deploy for free (Vercel + Neon, no credit card)

Create **two Vercel projects from this same repo**:

| Project | Root Directory | Environment variables |
| --- | --- | --- |
| API | `backend` | `DATABASE_URL`, `JWT_SECRET`, `BOARD_ACCOUNTS`, `CORS_ORIGIN=https://<website>.vercel.app`, `FRONTEND_URL=https://<website>.vercel.app`, `SMTP_*` (see Email) |
| Website | `frontend` | `NEXT_PUBLIC_API_URL=https://<api>.vercel.app/api` |

Redeploy the website after changing `NEXT_PUBLIC_API_URL` (it is baked in at build time).

**Human check (recommended in production).** The public forms (event registration, contact, newsletter, forgot password) all send email, so a script could use them to flood inboxes and use up the daily sending quota. Create a free [Cloudflare Turnstile](https://dash.cloudflare.com/?to=/:account/turnstile) widget for the website's domain, then set `TURNSTILE_SECRET_KEY` on the API and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` on the website (redeploy it). With both empty the check is off.

**Request limits** are counted in the database (`rate_limits` table), so they hold across all server instances. An account's login is paused for 15 minutes after 10 wrong passwords; a password-reset link still works meanwhile.

## Media page

Albums, photos and videos are managed in **Dashboard → Media** by roles with the "Manage the Media page" permission. Photos are stored in the database (budget `MEDIA_BUDGET_BYTES`, default 400 MB); videos are YouTube / Facebook / Google Drive links.

The original 37 photos were imported into the database once (November 2026) and their files removed from the website.

## Events

Events, registrations and door check-in are managed in **Dashboard → Events** (permissions "Manage events" and "Check people in"). Students register without an account and get a ticket page plus an email with a QR code; the board scans it in **Check-in**.

**Reminder emails** are sent the day before each event by a Vercel Cron job (`backend/vercel.json`: 06:00 and 09:00 UTC, i.e. 08:00/11:00 Cairo in winter, 09:00/12:00 in summer) calling `/api/cron/event-reminders`. Set `CRON_SECRET` (any long random string) in the backend's Vercel environment variables. Gmail allows about 500 emails a day: above roughly 300–400 emails in one day, switch to a dedicated email service (settings only).

## Tests

```bash
cd backend && npm run test:e2e   # uses an in-memory database
```
