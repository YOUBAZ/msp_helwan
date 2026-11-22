# Points system — design

Date: 2026-11-22 · Branch: `feature/points` · Status: approved in conversation ("just make the pointing
system for now. everything else is going to be decided later")

## Intent

The club wants to recognise effort during a season and, later, use it to pick the best member, best
leader and so on. This first step is the points system itself: board members give points with a reason,
members get points automatically for attending events, and every signed-in member can see the season's
leaderboard and their own points.

Decided in conversation: points come from board awards **and** event check-in; the leaderboard is for
signed-in members only (not public).

## Goals

- A points ledger: every change is a row with who, how many, why, by whom and when. Totals are always
  summed from it, never stored.
- Board members give (or take away) points with a reason, to one or several people at once.
- Event check-in automatically gives attendance points.
- Awards can be revoked with a reason; history is kept.
- Dashboard **Points** page for every signed-in member: season leaderboard, my total, rank and history.

## Deferred (to be decided later)

Committee membership and per-committee / leaders leaderboards, leaders only scoring their own committee,
officially named winners (Best Member, Best Leader…), monthly periods, a public Hall of Fame, rewards,
notifications. The ledger keeps `season_id` and an optional `committee_id` so these can be added without
reworking it.

## Anti-goals

- Totals that can drift from history (one source of truth: the ledger).
- Silent edits: awards are never edited or hard-deleted, only revoked with a reason.
- A points problem breaking door check-in at an event.
- People raising their own score.

## Approaches

1. **Append-only ledger `point_awards`, totals by `SUM` (chosen).** Auditable, filterable by season,
   revocation keeps history. Club-sized data, so summing on read is instant.
2. A points counter on users: no history, no per-season view, disputes can't be settled.
3. Points derived only from activity: can't capture judgment, which the board wants.

## Permissions (group "Points")

| Key | Label |
| --- | --- |
| `points.award` | Give points to members (with a reason) and revoke the awards you gave |
| `points.manage` | Revoke any award and manage point categories |

Seeing the leaderboard and your own points needs no permission. As with earlier features, existing roles
are not changed: the President has both automatically and ticks them for other roles under Roles.

## Data

**`point_categories`** — presets that pre-fill the award form.

- `id`, `name` (unique case-insensitive, 2–60), `default_points int` (−100…100), `active bool`,
  `sort_order int`, `system_key text NULL UNIQUE`, `created_at`.
- Seeded in this order: Task delivered +10 · Session / workshop given +20 · Event volunteering +15 ·
  Extra effort +5 · Missed deadline −5 · Unexcused absence −10 · **Event attendance +5**
  (`system_key = 'event_attendance'`: used by the automatic award; can be renamed, re-valued or
  deactivated, not deleted).
- Deleting a category that has awards is refused (409); deactivate it instead. Inactive categories are
  hidden from the award form.

**`point_awards`** — the ledger.

- `id`, `season_id → seasons ON DELETE CASCADE`, `user_id → users ON DELETE CASCADE`,
  `committee_id → committees ON DELETE SET NULL` (nullable, unused by the UI for now),
  `category_id → point_categories ON DELETE SET NULL` (nullable), `points int` (non-zero, −100…100),
  `reason text` (1–300), `source text` (`manual` | `event`), `event_id → events ON DELETE SET NULL`,
  `awarded_by → users ON DELETE SET NULL` (null = automatic), `created_at`, `revoked_at`,
  `revoked_by → users ON DELETE SET NULL`, `revoke_reason text`.
- Partial unique index `(event_id, user_id) WHERE source = 'event'`: one attendance award per event per
  person.
- Index on `(season_id, user_id)`. Totals ignore revoked rows.

## Rules

- **Season:** new awards go to the season with status `current`. With none, giving points returns 400
  "There is no current season yet. Publish one under Team Hierarchy first." Only the current season's
  awards can be revoked; archived seasons are read-only history. Draft seasons never show.
- **Who can receive:** any active account, except yourself (403 "You can't give points to yourself.").
- **Bulk:** one request may name 1–50 people; same points and reason for each, one row each,
  all-or-nothing (any invalid person rejects the whole request).
- **Revoke:** with `points.manage`, any award; with `points.award`, awards you gave. Reason required
  (1–300). Revoking twice → 409.
- **Automatic attendance:** after a check-in succeeds for the first time, if the registration's email
  matches an **active** account, that person gets the Event attendance category's points with reason
  "Attended <event title>", `source = 'event'`, `awarded_by` null. Skipped silently when the category is
  inactive or worth 0, there is no current season, no account matches, or they already have an
  attendance award for this event. Errors are logged and never fail the check-in.

## Points page (dashboard → "Points", everyone signed in)

- Season picker: non-draft seasons, newest first, current selected by default.
- **My points** card: total, rank, and history for that season (date, category, reason, points, "by
  <name>" or "Automatic"). Revoked awards are not shown to the member.
- **Leaderboard**: every active account, ranked by season total; equal totals share a rank (1, 2, 2, 4),
  then by name. Row: rank, photo, name, points. Accounts with 0 points are listed after the others.
- **Give points** button (`points.award`): pick people (search, multi-select), category (pre-fills
  points), points (editable, negative allowed), reason (required).
- **Awards** tab (`points.award` or `points.manage`): the season's awards, newest first, filter by person;
  revoked ones struck through with the revoke reason; Revoke button where allowed.
- **Categories** tab (`points.manage`): add, edit, move up/down, activate/deactivate, delete.
- Overview page shortcut: "See the points leaderboard".

## API (all require sign-in)

- `GET /points/seasons` → `{ seasons: {number,name,status}[], defaultNumber }`.
- `GET /points/leaderboard?season=<n>` → `{ season, rows: {userId,name,avatarUrl,points,rank}[] }`.
- `GET /points/me?season=<n>` → `{ season, total, rank, history[] }`.
- `GET /points/people` (`points.award`) → active accounts for the picker.
- `GET /points/categories` (`points.award` or `points.manage`) → all categories (form uses active ones).
- `POST /points/awards` (`points.award`) `{ userIds[], categoryId?, points, reason }` → `{ created }`.
- `GET /points/awards?season=<n>&userId=<id?>` (`points.award` or `points.manage`).
- `POST /points/awards/:id/revoke` (`points.award` or `points.manage`) `{ reason }`.
- `POST /points/categories`, `PATCH /points/categories/:id`, `DELETE /points/categories/:id`,
  `POST /points/categories/:id/move` `{direction}` (`points.manage`).

## Testing

Unit: ranking with ties. e2e: award → leaderboard and my totals; self-award refused; bulk all-or-nothing;
revoke drops from totals and needs permission; no current season → 400; automatic attendance award
happens once and only for a matching active account; check-in still succeeds if the attendance award
fails.
