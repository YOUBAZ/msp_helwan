import type { PathQuestion } from './types';

export type ScoreRow = {
  committeeId: string;
  score: number;
  max: number;
  percent: number;
};

/**
 * The most each committee can score: for every question, the highest points
 * any of its answers gives that committee. Committees not in `committeeIds`
 * (e.g. deleted ones) are ignored.
 */
export function maxScores(
  questions: PathQuestion[],
  committeeIds: string[],
): Record<string, number> {
  const max: Record<string, number> = Object.fromEntries(
    committeeIds.map((id) => [id, 0]),
  );
  for (const q of questions) {
    const best: Record<string, number> = {};
    for (const a of q.answers) {
      for (const p of a.points) {
        if (p.committeeId in max) {
          best[p.committeeId] = Math.max(best[p.committeeId] ?? 0, p.points);
        }
      }
    }
    for (const [id, pts] of Object.entries(best)) max[id] += pts;
  }
  return max;
}

/**
 * Ranks committees by match percent (score ÷ max), then score, then their
 * order in `committeeIds`. Committees that can never score are left out.
 * `chosen` maps questionId → answerId and is assumed already validated.
 */
export function score(
  questions: PathQuestion[],
  chosen: Record<string, string>,
  committeeIds: string[],
): ScoreRow[] {
  const max = maxScores(questions, committeeIds);
  const got: Record<string, number> = {};
  for (const q of questions) {
    const answer = q.answers.find((a) => a.id === chosen[q.id]);
    for (const p of answer?.points ?? []) {
      if (p.committeeId in max) {
        got[p.committeeId] = (got[p.committeeId] ?? 0) + p.points;
      }
    }
  }
  return committeeIds
    .map((id, order) => ({ id, order }))
    .filter(({ id }) => max[id] > 0)
    .map(({ id, order }) => {
      const s = got[id] ?? 0;
      return {
        row: {
          committeeId: id,
          score: s,
          max: max[id],
          percent: Math.round((100 * s) / max[id]),
        },
        order,
      };
    })
    .sort(
      (a, b) =>
        b.row.percent - a.row.percent ||
        b.row.score - a.row.score ||
        a.order - b.order,
    )
    .map(({ row }) => row);
}

type SeasonTest = {
  number: number;
  status: 'draft' | 'current' | 'archived';
  published: boolean;
};

/**
 * The season whose test is public: the current season's if published, else
 * the newest non-draft season with a published test, else null.
 */
export function pickPublicSeason(rows: SeasonTest[]): number | null {
  const current = rows.find((r) => r.status === 'current' && r.published);
  if (current) return current.number;
  const rest = rows
    .filter((r) => r.status !== 'draft' && r.published)
    .sort((a, b) => b.number - a.number);
  return rest[0]?.number ?? null;
}
