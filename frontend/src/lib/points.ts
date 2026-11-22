export type PointsSeason = { number: number; name: string; status: "current" | "archived" };

export type LeaderRow = {
  userId: string;
  name: string;
  avatarUrl: string | null;
  points: number;
  rank: number;
};

export type PointAward = {
  id: string;
  user: { id: string; name: string };
  points: number;
  reason: string;
  category: string | null;
  source: "manual" | "event";
  /** null = automatic (event attendance) */
  awardedBy: { id: string; name: string } | null;
  createdAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string | null;
};

export type MyPoints = {
  season: PointsSeason;
  total: number;
  rank: number | null;
  history: Pick<PointAward, "id" | "createdAt" | "category" | "reason" | "points" | "source" | "awardedBy">[];
};

export type PointCategory = {
  id: string;
  name: string;
  defaultPoints: number;
  active: boolean;
  systemKey: string | null;
};

export type PointsPerson = { id: string; name: string; email: string; avatarUrl: string | null };

/** "+10", "-5" */
export const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

export const fmtDay = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
