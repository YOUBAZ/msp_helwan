import { API_URL } from "@/lib/api";
import type { Committee, CommitteeTrack } from "@/lib/types";

/** The public test: questions and answers, never the points behind them. */
export type PublicPathTest = {
  season: { number: number; name: string };
  /** Changes whenever the board saves; sent back with the answers. */
  version: string;
  intro: string;
  questions: { id: string; text: string; answers: { id: string; text: string }[] }[];
};

export type PathResult = {
  committee: { id: string; name: string; icon: string; track: CommitteeTrack; description: string };
  percent: number;
  score: number;
};

/** The editable test (dashboard). */
export type PathPoints = { committeeId: string; points: number };
export type PathAnswer = { id: string; text: string; points: PathPoints[] };
export type PathQuestion = { id: string; text: string; answers: PathAnswer[] };
export type AdminPathTest = {
  published: boolean;
  intro: string;
  questions: PathQuestion[];
  updatedAt: string;
};
export type PathTestSeason = { id: string; number: number; name: string; status: "draft" | "current" | "archived" };
export type AdminPathTestView = {
  season: PathTestSeason;
  committees: Committee[];
  previous: (PathTestSeason & { hasTest: boolean }) | null;
  test: AdminPathTest | null;
  usage: { finished: number; top: { committeeId: string | null; name: string; count: number }[] };
};

/** The public test (cached for a minute like Committees); null when there's none or the API is down. */
export async function fetchPathTest(): Promise<PublicPathTest | null> {
  try {
    const res = await fetch(`${API_URL}/path-test`, { next: { revalidate: 60 } });
    if (!res.ok) return null;
    return (await res.json()) as PublicPathTest;
  } catch {
    return null;
  }
}

/** The most each committee can score (same rule as the server's scoring). */
export function maxScores(questions: PathQuestion[], committeeIds: string[]): Record<string, number> {
  const max: Record<string, number> = Object.fromEntries(committeeIds.map((id) => [id, 0]));
  for (const q of questions) {
    const best: Record<string, number> = {};
    for (const a of q.answers) {
      for (const p of a.points) {
        if (p.committeeId in max) best[p.committeeId] = Math.max(best[p.committeeId] ?? 0, p.points);
      }
    }
    for (const [id, pts] of Object.entries(best)) max[id] += pts;
  }
  return max;
}
