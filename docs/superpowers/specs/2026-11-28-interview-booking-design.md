# Interview booking — design

Date: 2026-11-28 · Branch: `feature/interviews` · Status: approved 2026-11-28 ("put this design now and go for implementation")

## Intent

Recruitment today: the President creates a recruitment event, candidates register and get a QR ticket,
then the board **messages or calls every candidate by hand** to agree an interview time, the candidate
comes, the QR is scanned, and accepted people are invited as members. The manual middle step is the
bottleneck. This feature lets candidates **book their own interview slot per committee** right after
registering, runs interviews for different committees **in parallel**, and gives each committee's Head and
Vice-heads a **calendar of who is coming when**, so nobody is confused on the day.

Scope ends at "the candidate has a confirmed interview time" plus showing it at check-in. Recording
interview results is out of scope.

## Decided in conversation

- Booking is built into the app ("our own Calendly"), not Calendly.
- **Holds:** picking a time holds it for 15 minutes; each pick counts on its own; a lost pick never undoes
  the registration or the other picks (see Registering).
- **One step:** for Recruitment events the candidate fills in the event's registration form **and picks
  their committees and interview times on the same page, submitted together**, and gets **one email** with
  the QR ticket and all interview times. Later changes happen on the booking page.
- Applies to **any event whose category is "Recruitment"** (case-insensitive, trimmed).
- A candidate applies to **one or more committees, no limit**; **one interview per committee**; their
  interviews may not overlap.
- The President (or the permission below) sets the hours **once for all committees**: interview days, a
  daily start and end time, slot length. Each committee can **block** individual slots.
- **Parallel:** one candidate per committee per slot by default; the President can raise it for a
  committee that runs more than one panel.
- Candidates can **cancel or reschedule themselves until 24 hours before** the interview; after that it is
  locked ("contact the club"). The President can move or cancel any booking any time. The candidate gets
  an **email on every booking, change and cancellation**; leaders just see the calendar update.
- Scanning the candidate's QR shows their interviews (e.g. "Back End 10:00 · DevOps 11:00").
- Committee **Head and Vice-heads** are picked on the Committees page (new **Leaders** field) and see
  their committee's interview calendar.
- Approach: **slots computed from the schedule rules** (no stored slot rows).
- The organiser **picks the season** whose committees are used, **defaulting to the current season**.

## Goals

- Candidate: on the event's registration page, fill in the form, tick committees and pick a free slot for
  each, submit once, get one email (ticket + interview times). Reschedule, cancel or add a committee later
  from the booking page (linked from that email and the ticket page).
- Organiser: set up the schedule, per-committee panels and blocked slots; see and manage every booking.
- Leaders: a calendar of their committee's interviews with the candidate's details.
- Door team: QR scan shows the candidate's interviews.

## Non-goals / deferred

Interview results/scores and accept-reject per committee, interviewer assignment to named people,
Google Calendar sync (an "Add to calendar" file is a possible later add-on), WhatsApp/SMS, different
hours per committee, waitlists for full slots.

## Anti-goals

- Two candidates holding the last place of the same committee slot (double booking).
- One candidate in two interviews at the same time.
- Leaders seeing candidates of committees they don't lead (unless they have the manage permission).
- Silent changes: every change to a booking emails the candidate.
- Interview booking breaking normal registration or door check-in.

## Approaches

1. **Slots computed from the schedule (chosen).** Store the schedule rules, per-committee panels, blocked
   slots and bookings; free slots are calculated on request. The schedule can change later (add a day,
   change hours) and bookings that no longer fit are flagged for the organiser to move. Double booking is
   prevented by checking capacity inside a transaction that locks the event row (the pattern already used
   for event capacity).
2. A stored row per slot per committee: simple counting, but every schedule change must regenerate rows
   without breaking bookings. Rejected.
3. Google Calendar integration: every leader must connect Google; heavy setup. Deferred.

Leaders: a **Leaders** field on each committee (chosen) rather than tagging Team Hierarchy positions with
a committee and role — simpler and doesn't depend on positions being set up exactly each season.

## Permission

`interviews.manage` — group "Interviews", label "Set up interview schedules and manage every interview
booking". Existing roles unchanged; the President has it automatically. Leaders need **no** permission to
see their own committee's calendar. Editing a committee's Leaders uses the existing `committees.manage`.

## Which committees

Recruitment has two stages, both using this feature: **board / high-board recruitment** (usually filling
the next season) and **member recruitment** (usually the current season).

- Each event's interview schedule stores a **season** (`season_id`), chosen by the organiser when setting
  up the schedule. The picker lists every season (drafts included) and **defaults to the current season**.
- Candidates see that season's committees; that season's committee leaders see the calendars.
- Publishing or archiving seasons later doesn't change a running recruitment.
- The season can't be changed once any booking exists (400 "Cancel the existing bookings first.").
- If the chosen season has no committees, the organiser page says so and booking stays closed.
- For board recruitment, extra details such as "Head or Vice-head?" go in the event's own registration
  form as a normal question. *(My call: no new concept needed.)* If the next season's committees have no
  leaders yet, only people with `interviews.manage` see that calendar.

## Data

**`committee_leaders`** — `committee_id → committees ON DELETE CASCADE`, `user_id → users ON DELETE
CASCADE`, `role text` (`head` | `vice`), `created_at`; primary key `(committee_id, user_id)`. Any number of
vice-heads; at most one head per committee (partial unique index). Copying a committee from the previous
season does **not** copy leaders.

**`interview_schedules`** — one per event.
- `event_id → events ON DELETE CASCADE` primary key, `season_id → seasons ON DELETE CASCADE`,
  `days jsonb` (list of `YYYY-MM-DD`, 1–14 days,
  sorted, unique), `day_start text` and `day_end text` (`HH:MM`, Cairo time, start < end),
  `slot_minutes int` (10–120), `panels jsonb` (`{committeeId: 1–10}`; missing = 1), `open bool` (default
  true; the organiser can pause booking), `updated_at`.
- Slots for a day: from `day_start`, every `slot_minutes`, while the slot **ends** by `day_end`.
- **Days must fall within the event's dates** (Cairo calendar days from `startsAt` to `endsAt`, or just the
  start day when there's no end). Saving a schedule outside them → 400 "Interview days must be between the
  event's start and end dates." *(My call: keeps "Happening now", check-in and the event page consistent;
  for a 3-day recruitment, set the event's end to the last day.)*

**`interview_blocks`** — `id`, `event_id → events CASCADE`, `committee_id → committees CASCADE` (NULL =
blocked for every committee, e.g. a lunch break), `starts_at timestamptz` (a slot start). Unique
`(event_id, committee_id, starts_at)` (NULLs distinct is fine: use a partial unique index for NULL).

**`interview_bookings`** — `id`, `event_id → events CASCADE`, `registration_id → event_registrations
CASCADE`, `committee_id → committees CASCADE`, `starts_at timestamptz`, `created_at`, `updated_at`.
Unique `(registration_id, committee_id)`. Cancelling **deletes** the row (the email is the record).

## Rules

- **Who can book:** a registration with status `confirmed` for a published, not-cancelled Recruitment
  event that has a schedule with `open = true`. Waitlisted candidates see "You can book once you have a
  seat." A cancelled registration's bookings are deleted with it (and the candidate isn't emailed twice:
  the registration-cancelled email mentions the interviews were cancelled too).
- **Free slot** for a committee: a slot start in the schedule, not blocked for that committee or for all,
  **at least 24 hours from now**, with fewer bookings than that committee's panels.
- **Book / reschedule:** the slot must be free; the candidate may not have another interview whose time
  overlaps it (same start; slots all have the same length). Done inside a transaction holding the event
  row lock. Rescheduling replaces the booking's time.
- **Self-cancel / self-reschedule:** only while the **current** booking starts more than 24 hours from now;
  otherwise 400 "Your interview is less than 24 hours away. Please contact the club to change it."
- **Organiser (`interviews.manage`):** may book, move or cancel any booking, ignoring the 24-hour rule and
  blocks, but **not** capacity or the no-overlap rule (409 with a clear message).
- **Schedule changes:** saving a schedule never deletes bookings. Bookings whose time is no longer a valid
  slot (day removed, hours shortened, slot length changed) or that exceed a committee's reduced panels are
  listed as **"Needs moving"** on the organiser's page.
- **Committee deleted:** its bookings go (cascade); candidates are **not** emailed *(my call: deleting a
  committee mid-recruitment is an admin mistake to avoid; the organiser page warns before it happens is out
  of scope)*.
- **Emails** (candidate): booked, moved (old → new time), cancelled (by them or by the club). One email per
  action listing the committee and time in Cairo time, plus a link to their booking page. Sent after the
  transaction, never blocking it; failures are logged.
- **Cancellations around the registration** *(my calls)*:
  - Candidate cancels their own registration (ticket page): bookings deleted; they get one short email
    "Your registration and interviews (<list>) are cancelled". (Today a self-cancel sends no email.)
  - The board cancels a registration: the existing email also lists the cancelled interviews.
  - The event is cancelled: bookings deleted; the existing event-cancelled email lists the candidate's
    cancelled interviews.
- **Check-in** stays once per event. Scanning always shows the candidate's interviews, including on an
  "already checked in" result, so a candidate with interviews on two days is handled at the door on day
  two. *(My call.)*
- **Reminders** (existing daily cron): for Recruitment events **with a schedule**, the generic "your event
  is tomorrow" reminder is replaced by the interview-day reminder below. *(My call: avoids two emails.)* the day before each interview day (Cairo), one email per candidate
  listing that day's interviews. Once, two days before the first interview day, confirmed candidates with
  **no** bookings get "You haven't booked your interview yet".

## Registering for a Recruitment event (one step)

On the event page, when the event is a Recruitment event and its schedule is open, the registration box
shows the event's form **followed by an "Your interviews" section** (the same committee + slot picker as
the booking page below). Submitting sends the answers and the picks together.

- **At least one interview is required** when booking is open *(my call: the point of the event is the
  interview)*: "Pick at least one committee and a time."
- **Holds (each pick counts on its own):** picking a time **holds** that place for **15 minutes** for this
  browser, so nobody can take it while the candidate is still filling in the form. Each committee's pick is
  held independently; picking another time releases the old hold. A countdown shows "Your times are held
  for mm:ss". The browser keeps a random hold token (sessionStorage) that identifies its holds.
- **On submit:** the registration is saved, and **each pick is booked independently**: a pick whose hold
  is still valid always succeeds; a pick whose hold expired succeeds if the place is still free. A pick
  that was really lost (hold expired and someone else took the place) does **not** undo the registration or
  the other interviews: the success screen asks the candidate to pick a new time for just that committee
  (on the booking page, which emails once when they book it).
- **Form answers survive a refresh:** the page keeps the candidate's answers in the browser
  (localStorage, per event) until registration succeeds.
- **One email:** the registration confirmation email for a Recruitment event includes the interview list
  that was booked
  (committee, day, time in Cairo time) and the "Change your interviews" link, alongside the QR ticket. No
  separate "booked" email for interviews made at registration.
- **Event full (waitlist):** if the registration would go to the waiting list, picks are **not** saved;
  the page says before submitting "The event is full — you'll join the waiting list and can book your
  interviews once you get a seat." When they're moved in, the existing "you got a seat" email gets the
  "Book your interviews" link.
- **Booking not open yet** (no schedule, or "Booking open" off): registration works exactly as today
  (no interview section); candidates book later from the booking page. *(My call.)*
- The 24-hour rule, clashes and capacity apply to picks exactly as on the booking page.

### Holds

**`interview_holds`** — `id`, `event_id → events CASCADE`, `committee_id → committees CASCADE`,
`starts_at`, `token text` (the browser's random token, 32–64 chars), `expires_at`, `created_at`. Unique
`(event_id, committee_id, token)` (one hold per committee per browser).

- An unexpired hold counts against the slot's capacity for **everyone except its own token**.
- `PUT /api/events/:id/interview-holds/:committeeId` `{ token, startsAt }` → replaces this token's hold for
  that committee; 409 if the place is full. `DELETE …/:committeeId?token=` releases it.
- Free slots for the registration page take the caller's token so its own holds show as picked, not full.
- Submitting the registration converts this token's holds into bookings and deletes them.
- Expired holds are ignored everywhere and removed lazily (on the next hold/booking write for that
  event) and by the daily cron.
- Abuse limits: holds require a published Recruitment event with booking open; one hold per committee per
  token; hold requests throttled (e.g. 30 per minute per client); holds last 15 minutes and are never
  extended by themselves (picking again restarts the 15 minutes).

## Candidate booking page `/tickets/<code>/interviews`

For changes after registering (and for anyone who registered before booking opened or came off the
waiting list). Reached from the confirmation email and a button on the ticket page. The ticket code is the
candidate's key (same as the ticket page today). Changes here send one email each, as in Rules.

```
Book your interviews — Recruitment 2027
Committees you're applying to:  [x] Back End  [x] DevOps & Cloud  [ ] HR …

Back End            Wed 10 Dec  [10:00] [10:20] [10:40] …   Thu 11 Dec …
                    ✓ Booked: Wed 10 Dec 10:20   [Change] [Cancel]
DevOps & Cloud      (pick a time)
```

- Committees listed technical first, then non-technical (the Committees page order).
- Slots grouped by day; full, blocked or too-soon slots aren't shown; times that clash with the
  candidate's other bookings are shown disabled with "You have another interview then".
- Unticking a committee with a booking asks "Cancel your Back End interview?".
- Locked bookings (< 24 h) show without Change/Cancel and the "contact the club" line.

## Dashboard

**Committees page (existing):** each committee gets a **Leaders** row: Head (one) and Vice-heads (any),
picked from active member accounts (search by name). Saved per committee.

**Interviews page (new, `/dashboard/interviews`)** — shown in the nav to people with `interviews.manage`
and to anyone who leads a committee in the season of a published Recruitment event's schedule.
- Event picker: published Recruitment events, newest first.
- **Organiser view** (`interviews.manage`):
  - Schedule: season (defaults to the current one), days (date pickers), daily start/end, slot length, "Booking open" switch; per-committee
    panels; block/unblock slots (per committee or all).
  - Grid: rows = slots, columns = committees; each cell shows booked candidates and free places.
  - Click a booking → move (to a free slot) or cancel. "Needs moving" list at the top.
  - Count: candidates with no booking yet (with names, for a follow-up call).
- **Leader view:** only the committees they lead (in the schedule's season), as a day-by-day list/calendar of their interviews with
  the candidate's name, email, the time, and the candidate's **registration form answers**, plus the
  candidate's other committees and times *(my call: leaders need this context to interview; answers are
  otherwise only for `events.manage`)*. Read-only.

**Event check-in (existing):** the scan result and the registrations list show the candidate's interviews
("Back End 10:00 · DevOps 11:00") for Recruitment events.

## API (sketch; builder may refine names)

Public:
- `GET /api/events/:id/interview-slots` → committees and free slots for the registration page (no
  candidate yet, so no clashes from other bookings; clashes among the candidate's own picks are checked on
  the page and again by the server).
- The existing `POST /api/events/:id/register` accepts `interviews: [{ committeeId, startsAt }]` for
  Recruitment events (validated as above; required when booking is open).

By ticket code:
- `GET /api/tickets/:code/interviews` → event, committees, the candidate's bookings (with `locked`), free
  slots per committee (and clashes), and why booking is unavailable if it is.
- `PUT /api/tickets/:code/interviews/:committeeId` `{ startsAt }` → book or reschedule.
- `DELETE /api/tickets/:code/interviews/:committeeId` → cancel.

Admin:
- `GET/PUT /api/admin/events/:id/interview-schedule` (`interviews.manage`).
- `POST/DELETE /api/admin/events/:id/interview-blocks` (`interviews.manage`).
- `GET /api/admin/events/:id/interviews` → all bookings + needs-moving + not-booked (`interviews.manage`),
  or only the caller's committees (leaders).
- `PUT /api/admin/interviews/:bookingId` `{ startsAt }`, `DELETE /api/admin/interviews/:bookingId`,
  `POST /api/admin/events/:id/interviews` `{ registrationId, committeeId, startsAt }` (`interviews.manage`).
- `GET /api/admin/interviews/mine` → events and committees the caller leads (drives the nav item).
- `PUT /api/admin/committees/:id/leaders` `{ headId?, viceIds[] }` (`committees.manage`).

## Testing

e2e also: registering with interviews in one request creates both and sends exactly one email containing
the times; a held place can't be taken by another token and is free again after expiry; a lost pick (hold
expired, place taken) still saves the registration and the other interviews and reports the lost one; a
full event puts the candidate on the waiting list with no bookings.

Unit: slot generation (days × hours × length, last slot must end by day_end), free-slot calculation
(blocks, panels, 24-hour cutoff, clashes), Cairo time conversion. e2e: booking only for confirmed
candidates of Recruitment events; two candidates racing for the last place → one 409; overlap refused;
self-change locked inside 24 h; organiser override; schedule change produces "needs moving"; leaders see
only their committees and get 403 elsewhere; check-in shows interviews; emails sent on book/move/cancel;
registration cancel removes bookings.

## Left to the builder

Component structure and styling (follow existing dashboard and public pages), the exact calendar layout,
email wording, and API naming details.
