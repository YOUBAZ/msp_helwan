/** Points an answer gives one committee. */
export type PathPoints = { committeeId: string; points: number };
export type PathAnswer = { id: string; text: string; points: PathPoints[] };
export type PathQuestion = { id: string; text: string; answers: PathAnswer[] };
