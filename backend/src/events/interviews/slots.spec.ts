import {
  cairoLocalToUtc,
  daysWithinEvent,
  freeSlots,
  isRecruitment,
  slotStarts,
} from './slots';

const iso = (d: Date[]) => d.map((x) => x.toISOString());

describe('cairoLocalToUtc', () => {
  it('converts winter time (UTC+2)', () => {
    expect(cairoLocalToUtc('2026-12-10', '10:00').toISOString()).toBe(
      '2026-12-10T08:00:00.000Z',
    );
  });

  it('converts summer time (UTC+3)', () => {
    expect(cairoLocalToUtc('2026-07-10', '10:00').toISOString()).toBe(
      '2026-07-10T07:00:00.000Z',
    );
  });
});

describe('slotStarts', () => {
  const base = {
    days: ['2026-12-10'],
    dayStart: '10:00',
    dayEnd: '11:00',
    slotMinutes: 20,
  };

  it('fills the day with slots that end by the end time', () => {
    expect(iso(slotStarts(base))).toEqual([
      '2026-12-10T08:00:00.000Z',
      '2026-12-10T08:20:00.000Z',
      '2026-12-10T08:40:00.000Z',
    ]);
    expect(slotStarts({ ...base, dayEnd: '10:50' })).toHaveLength(2);
  });

  it('covers every day, sorted', () => {
    const s = iso(slotStarts({ ...base, days: ['2026-12-11', '2026-12-10'] }));
    expect(s).toHaveLength(6);
    expect([...s].sort()).toEqual(s);
    expect(s[3]).toBe('2026-12-11T08:00:00.000Z');
  });
});

describe('freeSlots', () => {
  const now = new Date('2026-12-01T00:00:00Z');
  const a = new Date('2026-12-10T08:00:00Z');
  const b = new Date('2026-12-10T08:20:00Z');
  const soon = new Date('2026-12-01T20:00:00Z');

  it('drops blocked and full slots', () => {
    expect(
      freeSlots({
        slots: [a, b],
        panels: 1,
        blocked: new Set([a.getTime()]),
        taken: new Map(),
        now,
      }),
    ).toEqual([b]);
    expect(
      freeSlots({
        slots: [a, b],
        panels: 1,
        blocked: new Set(),
        taken: new Map([[b.getTime(), 1]]),
        now,
      }),
    ).toEqual([a]);
  });

  it('offers every slot that has not started, however soon it is', () => {
    const started = new Date('2026-11-30T23:40:00Z');
    const startingNow = now;
    const inFiveMinutes = new Date('2026-12-01T00:05:00Z');
    expect(
      freeSlots({
        slots: [started, startingNow, inFiveMinutes, soon, a],
        panels: 1,
        blocked: new Set(),
        taken: new Map(),
        now,
      }),
    ).toEqual([inFiveMinutes, soon, a]);
  });

  it('keeps a slot with places left on a committee with two panels', () => {
    expect(
      freeSlots({
        slots: [a],
        panels: 2,
        blocked: new Set(),
        taken: new Map([[a.getTime(), 1]]),
        now,
      }),
    ).toEqual([a]);
  });
});

describe('daysWithinEvent', () => {
  const e = {
    startsAt: new Date('2026-12-10T07:00:00Z'),
    endsAt: new Date('2026-12-12T14:00:00Z'),
  };

  it("accepts days within the event's Cairo dates", () => {
    expect(daysWithinEvent(['2026-12-10', '2026-12-12'], e)).toBe(true);
    expect(daysWithinEvent(['2026-12-13'], e)).toBe(false);
    expect(daysWithinEvent(['2026-12-09'], e)).toBe(false);
  });

  it('allows only the start day without an end time', () => {
    const one = { startsAt: e.startsAt, endsAt: null };
    expect(daysWithinEvent(['2026-12-10'], one)).toBe(true);
    expect(daysWithinEvent(['2026-12-11'], one)).toBe(false);
  });
});

describe('isRecruitment', () => {
  it('matches the Recruitment category, ignoring case and spaces', () => {
    expect(isRecruitment({ category: ' Recruitment ' })).toBe(true);
    expect(isRecruitment({ category: 'Workshop' })).toBe(false);
  });
});
