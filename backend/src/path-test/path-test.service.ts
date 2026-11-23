import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import {
  type Committee,
  CommitteesService,
} from '../committees/committees.service';
import { DB, type Database } from '../db/database';
import { pathTestResults, pathTests, seasons } from '../db/schema';
import { pickPublicSeason, score } from './scoring';
import type { PathQuestion } from './types';

type TestRow = typeof pathTests.$inferSelect;

export type PathResult = {
  committee: Pick<Committee, 'id' | 'name' | 'icon' | 'track' | 'description'>;
  percent: number;
  score: number;
};

const STALE = 'The test was just updated — please take it again.';

@Injectable()
export class PathTestService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly committees: CommitteesService,
  ) {}

  /** The test shown on the public page, or null when none is published. */
  private async publicRow() {
    const rows = await this.db
      .select({ test: pathTests, season: seasons })
      .from(pathTests)
      .innerJoin(seasons, eq(seasons.id, pathTests.seasonId));
    const number = pickPublicSeason(
      rows.map((r) => ({
        number: r.season.number,
        status: r.season.status,
        published: r.test.published,
      })),
    );
    return rows.find((r) => r.season.number === number) ?? null;
  }

  async publicTest() {
    const row = await this.publicRow();
    if (!row) throw new NotFoundException('There is no path test yet.');
    return {
      season: { number: row.season.number, name: row.season.name },
      version: row.test.updatedAt.toISOString(),
      intro: row.test.intro,
      questions: row.test.questions.map((q) => ({
        id: q.id,
        text: q.text,
        answers: q.answers.map((a) => ({ id: a.id, text: a.text })),
      })),
    };
  }

  /** Scores a finished public test and records one anonymous usage row. */
  async result(
    season: number,
    version: string,
    answers: Record<string, string>,
  ): Promise<{ results: PathResult[] }> {
    const row = await this.publicRow();
    if (
      !row ||
      row.season.number !== season ||
      row.test.updatedAt.toISOString() !== version
    ) {
      throw new ConflictException(STALE);
    }
    const results = await this.rank(row.test, answers);
    await this.db.insert(pathTestResults).values({
      seasonId: row.season.id,
      topCommitteeId: results[0]?.committee.id ?? null,
    });
    return { results };
  }

  /**
   * Checks that every question has one of its own answers (and nothing else),
   * then ranks the season's committees. Shared by the public result and the
   * dashboard preview.
   */
  async rank(
    test: Pick<TestRow, 'seasonId' | 'questions'>,
    answers: Record<string, string>,
  ): Promise<PathResult[]> {
    checkAnswers(test.questions, answers);
    const list = await this.committees.ofSeason(test.seasonId);
    const byId = new Map(list.map((c) => [c.id, c]));
    return score(
      test.questions,
      answers,
      list.map((c) => c.id),
    ).map((r) => {
      const c = byId.get(r.committeeId)!;
      return {
        committee: {
          id: c.id,
          name: c.name,
          icon: c.icon,
          track: c.track,
          description: c.description,
        },
        percent: r.percent,
        score: r.score,
      };
    });
  }
}

function checkAnswers(
  questions: PathQuestion[],
  answers: Record<string, string>,
) {
  const ids = new Set(questions.map((q) => q.id));
  const wrong = () => new BadRequestException('Please answer every question.');
  if (Object.keys(answers).some((k) => !ids.has(k))) throw wrong();
  for (const q of questions) {
    const a = answers[q.id];
    if (typeof a !== 'string' || !q.answers.some((x) => x.id === a)) {
      throw wrong();
    }
  }
}
