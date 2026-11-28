# Interview Booking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Candidates of a "Recruitment" event register and book one interview per committee in one step (with 15-minute holds), manage them later from their ticket, organisers set a shared schedule with per-committee panels and blocks, committee leaders see their calendars, and check-in shows each candidate's interviews.

**Architecture:** Pure slot/time logic in `backend/src/events/interviews/slots.ts`; an `InterviewsService` (same folder, provided by `EventsModule` to avoid module cycles) owns schedules, blocks, holds and bookings and is called by `RegistrationsService` for the one-step registration, cancellations, check-in and reminders. Committee leaders live in the committees module. Frontend: one `InterviewPicker` component shared by the registration box and the booking page; a new dashboard Interviews page; a Leaders dialog on Committees.

**Tech Stack:** NestJS 11, Drizzle, PGlite/PostgreSQL, class-validator, Jest + supertest; Next.js 15, React 19, Tailwind 4, lucide-react.

**Spec:** `docs/superpowers/specs/2026-11-28-interview-booking-design.md` — binding; read it first.

## Global Constraints

- Branch `feature/interviews` from `main`; conventional commits ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- New migration `012_interviews` appended to `backend/src/db/migrations.ts`; never edit earlier ones.
- Permission `interviews.manage`, group `Interviews`, label `Set up interview schedules and manage every interview booking`.
- Recruitment event ⇔ `event.category.trim().toLowerCase() === 'recruitment'`.
- All schedule times are Cairo local time (Egypt observes DST); store instants as UTC `timestamptz`.
- Limits: 1–14 days; `slot_minutes` 10–120; `day_start < day_end` (`HH:MM`); panels 1–10; hold 15 minutes; candidate changes only when the interview is > 24 h away; new bookings only for slots ≥ 24 h away (organiser exempt from 24 h and blocks, never from capacity/overlap).
- Exact copy: `"Your interview is less than 24 hours away. Please contact the club to change it."`, `"Pick at least one committee and a time."`, `"Interview days must be between the event's start and end dates."`, `"Cancel the existing bookings first."`, `"Your times are held for mm:ss"`.
- Never block registration or check-in on email; send after transactions, log failures (existing pattern).
- Backend checks: `npm run lint`, `npx tsc --noEmit`, `npm test`, `npm run test:e2e` (in `backend/`). Frontend: `npx tsc --noEmit`, `npx eslint src`; **do not run `npm run build` in `frontend/`** while the user's dev server shares `.next` — build in a scratchpad copy instead (`cp -r src public *.json next.config.* postcss.config.*` + symlinked `node_modules`).

## Review Focus

- **Two candidates holding/booking the last place at once** → exactly one gets it; the other's pick is reported lost (register) or 409 (hold/booking page). Tested in Tasks 4–6 by sequential requests against the same last place (true concurrency is enforced by the event row lock; reviewer checks every capacity write runs inside `lockEvent`).
- **Schedule edited after bookings exist** (day removed, hours shortened, panels reduced) → bookings kept, listed under "Needs moving"; free slots never go negative. Tested in Task 7.
- **DST boundary / Cairo conversion** → a slot "10:00" is 10:00 Cairo on both winter and summer dates. Tested in Task 1.
- **Candidate with interviews on two days scanned again on day two** → "already checked in" result still lists interviews. Tested in Task 8.
- **Leader of committee A requesting committee B's bookings or another event** → only their committees; 403 when they lead nothing in that event's season. Tested in Task 7.

---

### Task 1: Slot and time logic (pure)

**Files:** Create `backend/src/events/interviews/slots.ts`; Test `backend/src/events/interviews/slots.spec.ts`

**Interfaces — Produces:**
```ts
export type ScheduleRules = { days: string[]; dayStart: string; dayEnd: string; slotMinutes: number };
/** Cairo wall-clock date + time → UTC instant (handles DST). */
export function cairoLocalToUtc(day: string, hhmm: string): Date;
/** Every slot start, sorted; a slot must END by dayEnd. */
export function slotStarts(r: ScheduleRules): Date[];
export const isRecruitment = (e: { category: string }) => boolean;
export const HOLD_MINUTES = 15;
export const CHANGE_CUTOFF_MS = 24 * 3600 * 1000;
/** Free slot starts for one committee: in `slots`, not blocked, ≥ now+24h, taken < panels. */
export function freeSlots(p: { slots: Date[]; panels: number; blocked: Set<number>; taken: Map<number, number>; now: Date }): Date[];
/** True when every day lies within the event's Cairo dates (start day .. end day, or start day only). */
export function daysWithinEvent(days: string[], e: { startsAt: Date; endsAt: Date | null }): boolean;
```
(`blocked`/`taken` keyed by `Date.getTime()`.)

- [ ] **Step 1: Failing tests:** `cairoLocalToUtc('2026-12-10','10:00')` → `2026-12-10T08:00:00.000Z`; `cairoLocalToUtc('2026-07-10','10:00')` → `2026-07-10T07:00:00.000Z`. `slotStarts({days:['2026-12-10'],dayStart:'10:00',dayEnd:'11:00',slotMinutes:20})` → 3 slots 08:00Z, 08:20Z, 08:40Z; with `dayEnd:'10:50'` → 2 slots; two days → slots of both, sorted. `freeSlots` drops blocked, full (`taken ≥ panels`), and `< now+24h` slots; panels 2 with taken 1 keeps the slot. `daysWithinEvent(['2026-12-10','2026-12-12'], {startsAt: 2026-12-10T07:00Z, endsAt: 2026-12-12T14:00Z})` → true; `['2026-12-13']` → false; `endsAt:null` allows only the start day. `isRecruitment({category:' Recruitment '})` → true, `'Workshop'` → false.
- [ ] **Step 2:** `cd backend && npx jest src/events/interviews` → FAIL (module missing).
- [ ] **Step 3: Implement.** `cairoLocalToUtc`: guess UTC = local−2h, read the Cairo offset at that instant with `Intl.DateTimeFormat('en-US',{timeZone:'Africa/Cairo', timeZoneName:'longOffset'})`, correct once more. Reuse `cairoDate` from `../timeline` in `daysWithinEvent`.
- [ ] **Step 4:** same command → PASS.
- [ ] **Step 5: Commit** `feat(interviews): slot and Cairo time logic`.

### Task 2: Tables, permission, committee leaders

**Files:** Modify `backend/src/db/schema.ts`, `backend/src/db/migrations.ts`, `backend/src/access/permissions.ts`, `backend/src/committees/committees.service.ts`, `committees.controller.ts`, `dto.ts`; Test `backend/test/app.e2e-spec.ts` (new `describe('interviews')` block at the end).

**Interfaces — Produces:**
- Schema exports `committeeLeaders`, `interviewSchedules`, `interviewBlocks`, `interviewBookings`, `interviewHolds`, plus `eventRegistrations.interviewNudgeSentAt` (`interview_nudge_sent_at timestamptz`). Columns exactly as spec "Data" + "Holds", and `interview_bookings.reminder_sent_at timestamptz`. Indexes: `committee_leaders` PK `(committee_id,user_id)`, partial unique `(committee_id) WHERE role='head'`; `interview_blocks` unique `(event_id, committee_id, starts_at)` + partial unique `(event_id, starts_at) WHERE committee_id IS NULL`; `interview_bookings` unique `(registration_id, committee_id)`, index `(event_id, starts_at)`; `interview_holds` unique `(event_id, committee_id, token)`.
- `CommitteesService.adminSeason()` committees gain `leaders: { userId: string; name: string; role: 'head' | 'vice' }[]` (head first, then vices by name).
- `GET /api/admin/committees/people` (`committees.manage`) → `{ id, name }[]` active users by name.
- `PUT /api/admin/committees/:id/leaders` `{ headId: string | null, viceIds: string[] }` (`committees.manage`) → the committee's `leaders`. Rules: users must exist and be active (400 `"Pick active members only."`), head not also a vice (400), archived season → 400 (existing text), replaces all leaders.
- Copying a committee (`copy`) does not copy leaders (no change needed; assert in test).

- [ ] **Step 1: Failing e2e:** President sees `interviews.manage` in `/api/auth/me`; set Season 26?—archived → 400; on the current season (27, has committees by then — create one via API if empty) set head = President, viceIds = [a member created via `inviteAndJoin`] → 200, `leaders` = `[{role:'head',…},{role:'vice',…}]`; head also in viceIds → 400; unknown uuid → 400; `GET people` lists both; non-`committees.manage` → 403.
- [ ] **Step 2:** `npm run test:e2e` → new tests FAIL.
- [ ] **Step 3: Implement** migration `012_interviews` (all five tables, the two new columns), schema, permission (after `events.checkin`), committees service/controller/DTO.
- [ ] **Step 4:** full backend checks → PASS.
- [ ] **Step 5: Commit** `feat(interviews): tables, permission and committee leaders`.

### Task 3: Schedule and blocks (organiser API)

**Files:** Create `backend/src/events/interviews/interviews.service.ts`, `interviews.controller.ts` (admin + public controllers), `dto.ts`; Modify `backend/src/events/events.module.ts`; Test e2e.

**Interfaces — Produces:**
- `InterviewsService` (provider in `EventsModule`, exported) with:
  - `schedule(eventId): Promise<ScheduleView | null>` where `ScheduleView = { seasonId, season: {id,number,name,status}, days, dayStart, dayEnd, slotMinutes, panels: Record<string, number>, open: boolean, updatedAt }`.
  - `saveSchedule(eventId, dto: ScheduleDto)`; `setBlock(eventId, { committeeId: string | null, startsAt: string }, blocked: boolean)`.
  - `committeesOf(seasonId): Promise<Committee[]>` (via `CommitteesService.ofSeason`; `CommitteesModule` is imported by `EventsModule`).
- Admin routes (`interviews.manage`): `GET /api/admin/events/:id/interview-schedule` → `{ schedule: ScheduleView | null, seasons: {id,number,name,status}[], defaultSeasonId, committees: Committee[], blocks: {committeeId: string|null, startsAt: string}[] }` (`defaultSeasonId` = current season, else newest non-draft); `PUT` same path with `ScheduleDto { seasonId, days: string[], dayStart, dayEnd, slotMinutes, panels: Record<string, number>, open: boolean }`; `POST /api/admin/events/:id/interview-blocks` `{ committeeId: uuid|null, startsAt }` → 201; `DELETE` same path with same body → 204.
- Validation: event must be recruitment (400 `"Interview booking is only for events in the Recruitment category."`); days format, sorted unique, 1–14, `daysWithinEvent` (spec copy); times `HH:MM`, start<end; slotMinutes 10–120; panels keys are committees of the chosen season, values 1–10; changing `seasonId` while bookings exist → 400 `"Cancel the existing bookings first."`; block `startsAt` must be one of `slotStarts`, committee in season.

- [ ] **Step 1: Failing e2e:** create a published Recruitment event starting in 10 days, ending 12 days out (Cairo days computed in the test with the same `cairoDate` helper); non-recruitment event → 400; GET before save → `schedule: null`, `defaultSeasonId` = Season 27's id; save 2 days 10:00–12:00, 20 min, panels `{[backEnd]: 2}` → 200; day outside event → 400 with spec copy; `dayStart >= dayEnd` → 400; block a slot for one committee and for all → appear in GET `blocks`; unblock → gone; member without permission → 403.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** full backend checks → PASS.
- [ ] **Step 5: Commit** `feat(interviews): schedule and blocked slots`.

### Task 4: Public slots and holds

**Files:** Modify `interviews.service.ts`, `interviews.controller.ts`, `dto.ts`; Test e2e.

**Interfaces — Produces:**
- `InterviewsService.takenCounts(tx | db, eventId, exceptToken?: string): Promise<Map<string /*committeeId*/, Map<number, number>>>` — bookings + unexpired holds of other tokens.
- `GET /api/events/:id/interview-slots?token=<t>` → `{ open: boolean, reason?: string, committees: {id,name,icon,track}[], free: Record<string /*committeeId*/, string[] /*ISO*/>, held: {committeeId, startsAt, expiresAt}[] }`. `open=false` with `reason` when: not recruitment / not published / cancelled / no schedule / `open` off / season has no committees ("Interview booking isn't open yet."). A slot this token holds is included in `free` for that committee.
- `PUT /api/events/:id/interview-holds/:committeeId` `{ token, startsAt }` → `{ committeeId, startsAt, expiresAt }` (15 min); 409 `"That time was just taken — pick another."` when full for others; 400 when not a free slot (blocked/too soon/not in schedule). Inside a transaction with `lockEvent` (export it from `RegistrationsService` as a shared helper in `backend/src/events/lock.ts`: `lockEvent(tx, eventId): Promise<EventRow>`; refactor `RegistrationsService` to use it). Deletes expired holds of the event first. Throttle 30/min.
- `DELETE /api/events/:id/interview-holds/:committeeId?token=` → 204.
- `HoldDto { token: string matching /^[A-Za-z0-9_-]{32,64}$/, startsAt: ISO }`.

- [ ] **Step 1: Failing e2e** (Task 3's event; Back End panels 2, DevOps panels 1): token A holds DevOps slot S → 200; token B holding S → 409; `GET slots?token=B` lacks S for DevOps, `?token=A` includes it and lists it in `held`; A re-picks S2 → S free again for B; expired hold (set `expires_at` in the past via `app.get(InterviewsService)`'s `db`, as the points block does) → B can hold S; Back End S held by A and B (panels 2) → third token C → 409; bad token format → 400; blocked slot → 400.
- [ ] **Step 2–4:** run FAIL → implement → full checks PASS.
- [ ] **Step 5: Commit** `feat(interviews): public free slots and 15-minute holds`.

### Task 5: Register and book in one step

**Files:** Modify `backend/src/events/registrations.service.ts` (`register`), `backend/src/events/dto.ts` (`RegisterDto`), `backend/src/events/emails.ts` (`ticketEmail`), `interviews.service.ts`; Test e2e.

**Interfaces:**
- Consumes: `takenCounts`, `slotStarts`, `freeSlots`, `lockEvent`.
- Produces:
  - `RegisterDto` gains optional `interviews?: { committeeId: uuid; startsAt: ISO }[]` (≤ 30, unique committeeIds) and optional `holdToken?: string` (same format as HoldDto).
  - `InterviewsService.bookPicks(tx, event: EventRow, r: Registration, picks, token: string | undefined, now): Promise<{ booked: BookingBrief[]; lost: { committeeId: string; startsAt: string; reason: 'taken' | 'invalid' }[] }>` where `BookingBrief = { committeeId: string; committee: string; startsAt: string }`. Each pick independently: valid slot of the schedule, not blocked, ≥24 h, no clash with an earlier pick in this request, and either this token holds it (unexpired) or `taken(others) < panels`; then insert booking; finally delete all holds of this token for the event.
  - `register()` response adds `interviews?: { booked: BookingBrief[]; lost: … }` for recruitment events with booking open.
  - When booking is open and status would be `confirmed`: zero picks → 400 `"Pick at least one committee and a time."` (checked before inserting). Waitlisted → picks ignored, token holds deleted, `interviews` omitted.
  - `ticketEmail(p, e, link, qr, promoted, interviews?: BookingBrief[], bookingLink?: string)` — when given, lists "Your interviews:" with committee + `formatCairo(startsAt)` and a "Change your interviews" link (`bookingLink` = `${frontend}/tickets/<code>/interviews`); `promoted` emails for recruitment events include "Book your interviews" `bookingLink`.

- [ ] **Step 1: Failing e2e:** register with 2 picks on free slots → 201, both booked, `outbox` has exactly one new mail to that address whose html contains both committee names; register with no picks while open → 400 spec copy; candidate A holds DevOps S with token A, candidate B registers picking DevOps S with token B → B's registration saved (201), `lost` = DevOps S `taken`, B's other pick booked; A then registers with token A picking S → booked; two picks at the same time for different committees → second `lost: invalid`; full event (capacity 1, already 1 confirmed) → waitlisted, no bookings, no `interviews` field; non-recruitment event ignores `interviews`.
- [ ] **Step 2–4:** FAIL → implement → full checks PASS.
- [ ] **Step 5: Commit** `feat(interviews): register and book interviews in one step`.

### Task 6: Candidate booking page API

**Files:** Modify `interviews.service.ts`, `interviews.controller.ts`, `backend/src/events/emails.ts`; Test e2e.

**Interfaces — Produces:**
- `GET /api/tickets/:code/interviews` → `{ event: {id,title}, status, open, reason?, committees, bookings: { id, committeeId, committee, startsAt, locked: boolean }[], free: Record<string, string[]> }` (`locked` = starts ≤ 24 h from now).
- `PUT /api/tickets/:code/interviews/:committeeId` `{ startsAt }` → booking; books or reschedules (inside `lockEvent`); rules: registration `confirmed`, booking open, slot free (spec), no clash with the candidate's other bookings (409 `"You have another interview at that time."`), existing booking not locked (400 spec copy). Emails: `interviewBookedEmail` or `interviewMovedEmail` (old → new).
- `DELETE /api/tickets/:code/interviews/:committeeId` → 204; locked → 400 spec copy; email `interviewCancelledEmail(p, e, item, byClub: false)`.
- Emails in `emails.ts`: `interviewBookedEmail(p, e, item: BookingBrief, link)`, `interviewMovedEmail(p, e, committee, from: Date, to: Date, link)`, `interviewCancelledEmail(p, e, item, byClub: boolean, link)`.

- [ ] **Step 1: Failing e2e:** GET shows bookings from Task 5 with `locked:false`; reschedule to another free slot → 200 + moved email; clash → 409; cancel → 204 + cancelled email; add a new committee → 200 + booked email; waitlisted ticket → `open:false`; locked case: event starting tomorrow with today+1 schedule, organiser books a slot < 24 h (Task 7 route is not ready — insert the booking through `app.get(InterviewsService)`'s `db`), candidate PUT/DELETE → 400 spec copy.
- [ ] **Step 2–4:** FAIL → implement → full checks PASS.
- [ ] **Step 5: Commit** `feat(interviews): candidates manage their interviews from the ticket`.

### Task 7: Organiser and leader bookings API

**Files:** Modify `interviews.service.ts`, `interviews.controller.ts`; Test e2e.

**Interfaces — Produces:**
- `GET /api/admin/interviews/mine` (any signed-in user) → `{ events: { id, title, startsAt, committees: {id,name}[] }[], manage: boolean }`: published recruitment events with a schedule whose season has committees the caller leads (all committees when `interviews.manage`).
- `GET /api/admin/events/:id/interviews` (signed in) → `{ schedule: ScheduleView, committees: Committee[] (only led ones unless manager), slots: string[] (all slot starts), bookings: { id, registrationId, name, email, committeeId, startsAt, answers, form, otherInterviews: {committee, startsAt}[] }[], needsMoving: bookingId[], notBooked: {registrationId, name, email}[] (manager only) }`. Not manager and leads nothing in that season → 403. `answers` included for leaders and managers.
- Manager only: `POST /api/admin/events/:id/interviews` `{ registrationId, committeeId, startsAt }`, `PUT /api/admin/interviews/:bookingId` `{ startsAt }`, `DELETE /api/admin/interviews/:bookingId` — ignore 24 h and blocks; enforce slot exists in schedule, capacity, no clash (409); emails `byClub: true`.
- `needsMoving`: bookings whose `startsAt` is not in `slotStarts(schedule)`, or beyond the committee's panels for that slot (latest-created first are flagged).

- [ ] **Step 1: Failing e2e:** leader (the vice from Task 2) sees only their committee's bookings with answers; leader of nothing → 403; manager sees all + `notBooked` lists a confirmed registrant without bookings; `mine` returns the event for the leader; manager moves a booking into a slot < 24 h → 200 + email; into a full slot → 409; manager cancels → 204 + email; shorten the schedule to 10:00–10:40 → booking at 11:00 appears in `needsMoving`; reduce panels 2→1 with two bookings in one slot → one flagged.
- [ ] **Step 2–4:** FAIL → implement → full checks PASS.
- [ ] **Step 5: Commit** `feat(interviews): organiser and leader views of bookings`.

### Task 8: Cancellations, check-in and reminders

**Files:** Modify `registrations.service.ts` (`cancelByTicket`, `cancelByBoard`, `cancelEvent`/`sendCancelNotices`, `checkinRow`, `boardList`, `sendReminders`), `emails.ts`, `interviews.service.ts`; Test e2e.

**Interfaces — Produces:**
- `InterviewsService.ofRegistrations(ids: string[]): Promise<Map<string, BookingBrief[]>>` and `deleteForRegistration(tx, registrationId): Promise<BookingBrief[]>`, `deleteForEvent(tx, eventId)`.
- Self-cancel: bookings deleted in the same transaction; email `selfCancelledEmail(p, e, interviews)` sent only when the event is recruitment (keeps today's behaviour for other events).
- Board cancel / event cancel: existing emails gain an optional `interviews: BookingBrief[]` list ("Your interviews were cancelled too: …"); event-cancel deletes bookings after collecting them per registration (collect before deleting so the notice can list them).
- Check-in results (`checked_in`, `already`, waitlisted/cancelled too) gain `interviews: BookingBrief[]`; `boardList` rows gain `interviews: BookingBrief[]`.
- `sendReminders`: skip the generic reminder for recruitment events that have a schedule; send `interviewReminderEmail(p, e, items, link)` once per registration per Cairo day for bookings starting tomorrow (mark `reminder_sent_at` on those bookings); send `notBookedEmail(p, e, bookingLink)` once (`interview_nudge_sent_at`) to confirmed registrants with no bookings when the first schedule day is 2 Cairo days after `now`; delete expired holds.

- [ ] **Step 1: Failing e2e:** self-cancel removes bookings and sends the email listing them; board cancel email lists interviews; event cancel deletes bookings and the notice lists them; scan → `interviews` listed, second scan `already` still lists them; `sendReminders(now = day before first interview day 07:00Z)` via `app.get(RegistrationsService)` → one interview reminder per candidate, no generic reminder for that event; second call sends nothing new; `now` two days before → nudge only to the not-booked registrant, once.
- [ ] **Step 2–4:** FAIL → implement → full checks PASS.
- [ ] **Step 5: Commit** `feat(interviews): cancellations, check-in display and reminders`.

### Task 9: Candidate pages (frontend)

**Files:** Create `frontend/src/lib/interviews.ts`, `frontend/src/components/interviews/InterviewPicker.tsx`, `frontend/src/app/tickets/[code]/interviews/page.tsx`; Modify `frontend/src/components/events/RegistrationBox.tsx`, `frontend/src/app/tickets/[code]/page.tsx`.

**Interfaces:**
- `lib/interviews.ts`: types matching Tasks 4–6 responses; `holdToken(): string` (sessionStorage `msp_hold_token`, `crypto.randomUUID()+randomUUID` stripped of dashes → 64 chars); helpers `fmtSlot(iso)` (Cairo `EEE d MMM HH:mm` via `Intl` with `timeZone:'Africa/Cairo'`).
- `InterviewPicker` props: `{ committees; free: Record<string,string[]>; value: Record<string /*committeeId*/, string /*ISO*/ | null>; onPick(committeeId, iso | null): Promise<void>; clashes?: Set<string>; locked?: Set<string> }` — committee checkboxes (technical first), slots grouped by Cairo day as buttons; clashing times disabled with "You have another interview then".
- `RegistrationBox`: for recruitment events (event has `category`), fetch `/events/:id/interview-slots?token=`; when `open`, render the picker after the form; each pick calls the hold API (on 409 show the message and refresh slots); show the countdown `"Your times are held for mm:ss"` from the earliest `expiresAt`; submit sends `interviews` + `holdToken`; keep form answers in localStorage key `msp_reg_<eventId>` (restore on load, clear on success); success screen lists booked interviews and, for each `lost`, "Pick a new time for <Committee>" linking to the booking page.
- Booking page `/tickets/[code]/interviews`: GET by ticket; picker in "immediate" mode (each pick PUTs; untick asks "Cancel your <Committee> interview?" then DELETEs); locked bookings shown without actions plus the contact line.
- Ticket page: "Book / change your interviews" button for recruitment events when status is confirmed.

- [ ] **Step 1: Implement** the files.
- [ ] **Step 2: Verify** in headless Chromium (Playwright from the earlier session's scratchpad) against an in-memory API with `CORS_ORIGIN` set and a scratchpad copy of the frontend: register with two picks → success lists both; second browser context holds a slot → first context sees it disappear after refresh; booking page reschedule and cancel work; refresh keeps form answers.
- [ ] **Step 3:** frontend `tsc` + `eslint` → clean. **Step 4: Commit** `feat(interviews): register-and-book and the booking page`.

### Task 10: Dashboard (frontend)

**Files:** Create `frontend/src/app/dashboard/interviews/page.tsx`, `frontend/src/components/dashboard/InterviewSchedule.tsx`, `frontend/src/components/dashboard/LeadersDialog.tsx`; Modify `frontend/src/app/dashboard/layout.tsx`, `frontend/src/app/dashboard/committees/page.tsx`, `frontend/src/app/dashboard/events/[id]/page.tsx` (registration rows), `frontend/src/app/dashboard/events/[id]/checkin/page.tsx`.

**Interfaces:**
- Nav item `{ href: "/dashboard/interviews", label: "Interviews", Icon: CalendarClock }` shown when the user has `interviews.manage` or `GET /admin/interviews/mine` returns events (fetch once in the layout).
- Interviews page: event picker from `mine`; **manager**: `InterviewSchedule` (season select defaulting to `defaultSeasonId`, day list with add/remove date inputs, start/end, slot length, "Booking open" switch, panels per committee, save) + grid (rows = slot starts grouped by day, columns = committees; cell shows names and free places; click empty cell → block/unblock; click booking → modal move (select of free slots) / cancel) + "Needs moving" list + "Not booked yet" list; **leader**: read-only per-day list of their committees' bookings with name, email, time, other interviews, expandable form answers.
- Committees page: "Leaders" button per committee (when not archived) → `LeadersDialog` (head select + vice multi-select from `GET /admin/committees/people`, search by name) → PUT; card shows "Head: X · Vice: Y".
- Event registrations list and check-in result show `interviews` as "Back End 10:00 · DevOps 11:00" (Cairo time).

- [ ] **Step 1: Implement.**
- [ ] **Step 2: Verify** in headless Chromium: set leaders, save a schedule, block a slot, see bookings from Task 9's run in the grid, move one, leader account sees only its committee, check-in shows interviews.
- [ ] **Step 3:** frontend `tsc` + `eslint` → clean; scratchpad-copy `next build` → succeeds. **Step 4: Commit** `feat(interviews): dashboard schedule, calendars and leaders`.
