import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { count, desc, eq, lt } from 'drizzle-orm';
import {
  type Committee,
  CommitteesService,
} from '../committees/committees.service';
import { DB, type Database } from '../db/database';
import { committees, pathTestResults, pathTests, seasons } from '../db/schema';
import type { SaveTestDto } from './dto';
import { pickPublicSeason, score } from './scoring';
import type { PathQuestion } from './types';

type TestRow = typeof pathTests.$inferSelect;
type SeasonRow = typeof seasons.$inferSelect;

const seasonInfo = (s: SeasonRow) => ({
  id: s.id,
  number: s.number,
  name: s.name,
  status: s.status,
});
const testInfo = (t: TestRow) => ({
  published: t.published,
  intro: t.intro,
  questions: t.questions,
  updatedAt: t.updatedAt.toISOString(),
});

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

  // ---------- Managing (pathtest.manage) ----------

  async adminSeasons() {
    const rows = await this.db
      .select()
      .from(seasons)
      .orderBy(desc(seasons.number));
    return rows.map(seasonInfo);
  }

  /** Everything the dashboard page needs for one season. */
  async adminView(seasonId: string) {
    const season = await this.season(seasonId);
    const previous = await this.previousSeason(season);
    const prevTest = previous ? await this.testOf(previous.id) : null;
    const test = await this.testOf(season.id);
    const list = await this.committees.ofSeason(season.id);
    return {
      season: seasonInfo(season),
      committees: list,
      previous: previous
        ? { ...seasonInfo(previous), hasTest: prevTest !== null }
        : null,
      test: test ? testInfo(test) : null,
      usage: await this.usage(season.id),
    };
  }

  /** Creates or replaces the season's test; keeps its published flag. */
  async save(seasonId: string, dto: SaveTestDto) {
    const season = await this.editableSeason(seasonId);
    const questions = await this.checkTest(season, dto.questions);
    const [row] = await this.db
      .insert(pathTests)
      .values({ seasonId: season.id, intro: dto.intro, questions })
      .onConflictDoUpdate({
        target: pathTests.seasonId,
        set: { intro: dto.intro, questions, updatedAt: new Date() },
      })
      .returning();
    return testInfo(row);
  }

  async publish(seasonId: string, published: boolean) {
    const season = await this.editableSeason(seasonId);
    const test = await this.testOf(season.id);
    if (!test) throw new NotFoundException('This season has no path test yet.');
    if (published && test.questions.length < 3) {
      throw new BadRequestException(
        'Add at least 3 questions before publishing.',
      );
    }
    const [row] = await this.db
      .update(pathTests)
      .set({ published })
      .where(eq(pathTests.id, test.id))
      .returning();
    return testInfo(row);
  }

  /**
   * Copies the previous season's test, re-linking points by committee name.
   * Points to names this season doesn't have are dropped and reported.
   */
  async copy(seasonId: string) {
    const season = await this.editableSeason(seasonId);
    if (await this.testOf(season.id)) {
      throw new ConflictException('This season already has a path test.');
    }
    const previous = await this.previousSeason(season);
    const source = previous ? await this.testOf(previous.id) : null;
    if (!previous || !source) {
      throw new BadRequestException(
        'The previous season has no path test to copy.',
      );
    }
    const from = new Map(
      (await this.committees.ofSeason(previous.id)).map((c) => [c.id, c.name]),
    );
    const to = new Map(
      (await this.committees.ofSeason(season.id)).map((c) => [
        c.name.toLowerCase(),
        c.id,
      ]),
    );
    const dropped = new Set<string>();
    const questions: PathQuestion[] = source.questions.map((q) => ({
      id: randomUUID(),
      text: q.text,
      answers: q.answers.map((a) => ({
        id: randomUUID(),
        text: a.text,
        points: a.points.flatMap((p) => {
          const name = from.get(p.committeeId);
          const id = name ? to.get(name.toLowerCase()) : undefined;
          if (!id) {
            if (name) dropped.add(name);
            return [];
          }
          return [{ committeeId: id, points: p.points }];
        }),
      })),
    }));
    const [row] = await this.db
      .insert(pathTests)
      .values({
        seasonId: season.id,
        intro: source.intro,
        questions,
        published: false,
      })
      .returning();
    return { test: testInfo(row), dropped: [...dropped].sort() };
  }

  async preview(seasonId: string, answers: Record<string, string>) {
    const season = await this.season(seasonId);
    const test = await this.testOf(season.id);
    if (!test) throw new NotFoundException('This season has no path test yet.');
    return { results: await this.rank(test, answers) };
  }

  private async usage(seasonId: string) {
    const rows = await this.db
      .select({
        committeeId: pathTestResults.topCommitteeId,
        name: committees.name,
        count: count(),
      })
      .from(pathTestResults)
      .leftJoin(committees, eq(committees.id, pathTestResults.topCommitteeId))
      .where(eq(pathTestResults.seasonId, seasonId))
      .groupBy(pathTestResults.topCommitteeId, committees.name);
    const top = rows
      .map((r) => ({
        committeeId: r.committeeId,
        name: r.name ?? 'Deleted committee',
        count: Number(r.count),
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    return { finished: top.reduce((n, r) => n + r.count, 0), top };
  }

  /** Ids unique, each committee once per answer and from this season. */
  private async checkTest(
    season: SeasonRow,
    questions: PathQuestion[],
  ): Promise<PathQuestion[]> {
    const own = new Set(
      (await this.committees.ofSeason(season.id)).map((c) => c.id),
    );
    const ids = new Set<string>();
    const unique = (id: string) => {
      if (ids.has(id)) {
        throw new BadRequestException(
          'Each question and answer needs its own id.',
        );
      }
      ids.add(id);
    };
    for (const q of questions) {
      unique(q.id);
      for (const a of q.answers) {
        unique(a.id);
        const seen = new Set<string>();
        for (const p of a.points) {
          if (seen.has(p.committeeId)) {
            throw new BadRequestException(
              'An answer can give points to each committee only once.',
            );
          }
          seen.add(p.committeeId);
          if (!own.has(p.committeeId)) {
            throw new BadRequestException(
              `A committee in this test isn't part of ${season.name}.`,
            );
          }
        }
      }
    }
    // Keep only the fields we know (the DTO classes carry no extras).
    return questions.map((q) => ({
      id: q.id,
      text: q.text,
      answers: q.answers.map((a) => ({
        id: a.id,
        text: a.text,
        points: a.points.map((p) => ({
          committeeId: p.committeeId,
          points: p.points,
        })),
      })),
    }));
  }

  private async testOf(seasonId: string) {
    const [t] = await this.db
      .select()
      .from(pathTests)
      .where(eq(pathTests.seasonId, seasonId));
    return t ?? null;
  }

  private async previousSeason(season: SeasonRow) {
    const [p] = await this.db
      .select()
      .from(seasons)
      .where(lt(seasons.number, season.number))
      .orderBy(desc(seasons.number))
      .limit(1);
    return p ?? null;
  }

  private async season(id: string) {
    const [s] = await this.db.select().from(seasons).where(eq(seasons.id, id));
    if (!s) throw new NotFoundException('Season not found.');
    return s;
  }

  /** Archived seasons are kept as they were (same rule as committees). */
  private async editableSeason(id: string) {
    const s = await this.season(id);
    if (s.status === 'archived') {
      throw new BadRequestException(
        `${s.name} is archived and can't be changed.`,
      );
    }
    return s;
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
