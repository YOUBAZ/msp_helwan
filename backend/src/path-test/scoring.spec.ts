import { maxScores, pickPublicSeason, score } from './scoring';
import type { PathQuestion } from './types';

const qs: PathQuestion[] = [
  {
    id: 'q1',
    text: 'One',
    answers: [
      { id: 'x', text: 'X', points: [{ committeeId: 'a', points: 3 }] },
      {
        id: 'y',
        text: 'Y',
        points: [
          { committeeId: 'b', points: 2 },
          { committeeId: 'c', points: 1 },
          { committeeId: 'gone', points: 5 },
        ],
      },
    ],
  },
  {
    id: 'q2',
    text: 'Two',
    answers: [
      {
        id: 'z',
        text: 'Z',
        points: [
          { committeeId: 'a', points: 1 },
          { committeeId: 'b', points: 3 },
        ],
      },
      { id: 'w', text: 'W', points: [] },
    ],
  },
];

describe('maxScores', () => {
  it('sums the best answer per question for each committee', () => {
    expect(maxScores(qs, ['a', 'b', 'c'])).toEqual({ a: 4, b: 5, c: 1 });
  });

  it('ignores committees that are not listed', () => {
    expect(maxScores(qs, ['a'])).toEqual({ a: 4 });
  });
});

describe('score', () => {
  it('ranks committees by match percent', () => {
    expect(score(qs, { q1: 'x', q2: 'z' }, ['a', 'b', 'c'])).toEqual([
      { committeeId: 'a', score: 4, max: 4, percent: 100 },
      { committeeId: 'b', score: 3, max: 5, percent: 60 },
      { committeeId: 'c', score: 0, max: 1, percent: 0 },
    ]);
  });

  it('keeps the given committee order on ties', () => {
    const r = score(qs, { q1: 'y', q2: 'w' }, ['c', 'b', 'a']);
    expect(r.map((x) => [x.committeeId, x.percent])).toEqual([
      ['c', 100],
      ['b', 40],
      ['a', 0],
    ]);
    const tie = score(qs, { q1: 'x', q2: 'w' }, ['c', 'b']);
    expect(tie.map((x) => x.committeeId)).toEqual(['c', 'b']);
  });

  it('leaves out committees that can never score', () => {
    const r = score(qs, { q1: 'x', q2: 'z' }, ['a', 'b', 'c', 'd']);
    expect(r.map((x) => x.committeeId)).not.toContain('d');
  });

  it('ignores points for committees that no longer exist', () => {
    const r = score(qs, { q1: 'y', q2: 'w' }, ['a', 'b', 'c']);
    expect(r.map((x) => x.committeeId)).not.toContain('gone');
  });

  it('rounds the percent', () => {
    const three: PathQuestion[] = [
      {
        id: 'q',
        text: 'Q',
        answers: [
          { id: 'one', text: '1', points: [{ committeeId: 'a', points: 1 }] },
          { id: 'three', text: '3', points: [{ committeeId: 'a', points: 3 }] },
        ],
      },
    ];
    expect(score(three, { q: 'one' }, ['a'])[0].percent).toBe(33);
  });
});

describe('pickPublicSeason', () => {
  const s = (
    number: number,
    status: 'draft' | 'current' | 'archived',
    published: boolean,
  ) => ({ number, status, published });

  it("prefers the current season's published test", () => {
    expect(
      pickPublicSeason([s(26, 'archived', true), s(27, 'current', true)]),
    ).toBe(27);
  });

  it('falls back to the newest published non-draft season', () => {
    expect(
      pickPublicSeason([s(26, 'archived', true), s(27, 'current', false)]),
    ).toBe(26);
    expect(
      pickPublicSeason([
        s(25, 'archived', true),
        s(26, 'archived', true),
        s(27, 'current', false),
      ]),
    ).toBe(26);
  });

  it('never picks a draft season', () => {
    expect(
      pickPublicSeason([
        s(26, 'archived', false),
        s(27, 'current', false),
        s(28, 'draft', true),
      ]),
    ).toBeNull();
    expect(pickPublicSeason([])).toBeNull();
  });
});
