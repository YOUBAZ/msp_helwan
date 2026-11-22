import { rank } from './ranking';

const p = (name: string, points: number) => ({ name, points });

describe('rank', () => {
  it('shares ranks on ties and skips the next ones', () => {
    const r = rank([p('Dina', 10), p('Ali', 30), p('Omar', 10), p('Sara', 5)]);
    expect(r.map((x) => [x.name, x.rank])).toEqual([
      ['Ali', 1],
      ['Dina', 2],
      ['Omar', 2],
      ['Sara', 4],
    ]);
  });

  it('lists people with 0 points last, after negative totals', () => {
    const r = rank([p('Zero', 0), p('Minus', -5), p('Plus', 5), p('Also0', 0)]);
    expect(r.map((x) => [x.name, x.rank])).toEqual([
      ['Plus', 1],
      ['Minus', 2],
      ['Also0', 3],
      ['Zero', 3],
    ]);
  });

  it('handles nobody', () => {
    expect(rank([])).toEqual([]);
  });
});
