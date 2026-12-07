import { describe, it, expect } from 'vitest';
import {
  PLUS_MILESTONES,
  STREAK_MILESTONES,
  evaluateCelebration,
  milestoneReached,
  plusDays,
  resetIfBroken,
  stateChanged
} from './celebrations';

describe('milestone lists', () => {
  it('has the agreed streak milestones (weekly steps early)', () => {
    expect([...STREAK_MILESTONES]).toEqual([7, 14, 35, 70, 140, 210, 365]);
  });

  it('has the agreed Plus milestones (1, 3, 6, 12 months)', () => {
    expect([...PLUS_MILESTONES]).toEqual([30, 90, 180, 365]);
  });
});

describe('milestoneReached (streak list)', () => {
  const streak = (value: number, last = 0) => milestoneReached(value, last, STREAK_MILESTONES);

  it('is null before the first milestone', () => {
    expect(streak(0)).toBeNull();
    expect(streak(1)).toBeNull();
    expect(streak(6)).toBeNull();
  });

  it('is null for values that are not a usable number', () => {
    expect(streak(-3)).toBeNull();
    expect(streak(Number.NaN)).toBeNull();
    expect(streak(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it.each([7, 14, 35, 70, 140, 210, 365])('hits %i exactly', (m) => {
    expect(streak(m)).toBe(m);
  });

  it('does not repeat once stored', () => {
    expect(streak(7, 7)).toBeNull();
    expect(streak(20, 14)).toBeNull();
    expect(streak(365, 365)).toBeNull();
  });

  it('gives a skipped tier once, the highest one, never a queue', () => {
    expect(streak(40, 14)).toBe(35); // 21 and 28 are not milestones; 35 is due
    expect(streak(100, 14)).toBe(70); // 35 was skipped, 70 is the highest due
    expect(streak(400, 0)).toBe(365);
  });

  it('keeps going every 365 days after the list', () => {
    expect(streak(729, 365)).toBeNull();
    expect(streak(730, 365)).toBe(730);
    expect(streak(800, 730)).toBeNull();
    expect(streak(1095, 730)).toBe(1095);
    expect(streak(1100, 365)).toBe(1095); // skipped 730, highest due wins
  });

  it('ignores a fraction of a day', () => {
    expect(streak(6.9)).toBeNull();
    expect(streak(7.4)).toBe(7);
  });
});

describe('milestoneReached (Plus list)', () => {
  const plus = (value: number, last = 0) => milestoneReached(value, last, PLUS_MILESTONES);

  it('is null before 30 days', () => {
    expect(plus(29)).toBeNull();
  });

  it.each([30, 90, 180, 365])('hits %i exactly', (m) => {
    expect(plus(m)).toBe(m);
  });

  it('gives the highest tier due, once', () => {
    expect(plus(100, 30)).toBe(90);
    expect(plus(100, 90)).toBeNull();
    expect(plus(200, 0)).toBe(180);
  });

  it('keeps going every 365 days after a year', () => {
    expect(plus(729, 365)).toBeNull();
    expect(plus(730, 365)).toBe(730);
  });
});

describe('resetIfBroken', () => {
  it('keeps the stored milestone while the value has not dropped below it', () => {
    expect(resetIfBroken(30, 14)).toBe(14);
    expect(resetIfBroken(14, 14)).toBe(14);
  });

  it('resets to 0 when the value is below the stored milestone', () => {
    expect(resetIfBroken(3, 14)).toBe(0);
    expect(resetIfBroken(0, 7)).toBe(0);
  });

  it('stays 0 when nothing was stored', () => {
    expect(resetIfBroken(0, 0)).toBe(0);
  });
});

describe('plusDays', () => {
  const now = new Date('2027-03-02T12:00:00Z');

  it('is null with no start date (free, trial, expired)', () => {
    expect(plusDays(null, now)).toBeNull();
    expect(plusDays(undefined, now)).toBeNull();
  });

  it('is null for an unreadable date', () => {
    expect(plusDays('not a date', now)).toBeNull();
  });

  it('counts whole 24-hour days', () => {
    expect(plusDays('2027-01-31T12:00:00Z', now)).toBe(30); // across a month end
    expect(plusDays('2027-01-31T12:00:01Z', now)).toBe(29); // one second short of 30 days
  });

  it('accepts a Date and a timestamp with an offset', () => {
    expect(plusDays(new Date('2027-01-31T12:00:00Z'), now)).toBe(30);
    expect(plusDays('2027-01-31T21:00:00+09:00', now)).toBe(30);
  });

  it('is not moved by a daylight-saving change (24-hour units)', () => {
    // 2027-03-14 02:00 US clocks go forward; the elapsed time is still exact 24-hour days.
    const start = '2027-03-10T12:00:00Z';
    expect(plusDays(start, new Date('2027-04-09T12:00:00Z'))).toBe(30);
  });

  it('counts a start date in the future as 0', () => {
    expect(plusDays('2027-03-05T00:00:00Z', now)).toBe(0);
  });
});

describe('stateChanged', () => {
  it('detects a change in either milestone', () => {
    expect(stateChanged({ lastStreak: 0, lastPlus: 0 }, { lastStreak: 0, lastPlus: 0 })).toBe(
      false
    );
    expect(stateChanged({ lastStreak: 0, lastPlus: 0 }, { lastStreak: 7, lastPlus: 0 })).toBe(true);
    expect(stateChanged({ lastStreak: 0, lastPlus: 0 }, { lastStreak: 0, lastPlus: 30 })).toBe(
      true
    );
  });
});

describe('evaluateCelebration', () => {
  const state = (lastStreak = 0, lastPlus = 0) => ({ lastStreak, lastPlus });

  it('does nothing below every milestone', () => {
    const r = evaluateCelebration({ streak: 3, plusDays: null, ...state() });
    expect(r.celebration).toBeNull();
    expect(r.next).toEqual(state());
  });

  it('celebrates a streak milestone and stores it', () => {
    const r = evaluateCelebration({ streak: 7, plusDays: null, ...state() });
    expect(r.celebration).toEqual({ kind: 'streak', milestone: 7 });
    expect(r.next).toEqual(state(7, 0));
  });

  it('does not replay after the milestone was stored (reload, restart, second device)', () => {
    const first = evaluateCelebration({ streak: 7, plusDays: null, ...state() });
    const again = evaluateCelebration({ streak: 7, plusDays: null, ...first.next });
    expect(again.celebration).toBeNull();
    expect(again.next).toEqual(first.next);
  });

  it('celebrates the next streak tier on a later day', () => {
    const r = evaluateCelebration({ streak: 14, plusDays: null, ...state(7) });
    expect(r.celebration).toEqual({ kind: 'streak', milestone: 14 });
  });

  it('a broken streak resets, and a rebuilt streak celebrates the same milestone again', () => {
    const broken = evaluateCelebration({ streak: 1, plusDays: null, ...state(35) });
    expect(broken.celebration).toBeNull();
    expect(broken.next).toEqual(state(0, 0)); // reset is stored

    const rebuilt = evaluateCelebration({ streak: 7, plusDays: null, ...broken.next });
    expect(rebuilt.celebration).toEqual({ kind: 'streak', milestone: 7 });
  });

  it('celebrates a Plus milestone for a paid member', () => {
    const r = evaluateCelebration({ streak: 2, plusDays: 30, ...state() });
    expect(r.celebration).toEqual({ kind: 'plus', milestone: 30 });
    expect(r.next).toEqual(state(0, 30));
  });

  it('never celebrates Plus for a learner who is not a paid member', () => {
    const r = evaluateCelebration({ streak: 2, plusDays: null, ...state() });
    expect(r.celebration).toBeNull();
  });

  it('shows the streak first when both are due, and leaves Plus due for next time', () => {
    const first = evaluateCelebration({ streak: 35, plusDays: 90, ...state(14, 30) });
    expect(first.celebration).toEqual({ kind: 'streak', milestone: 35 });
    expect(first.next).toEqual(state(35, 30)); // lastPlus untouched

    const second = evaluateCelebration({ streak: 36, plusDays: 91, ...first.next });
    expect(second.celebration).toEqual({ kind: 'plus', milestone: 90 });
    expect(second.next).toEqual(state(35, 90));
  });

  it('resets the Plus milestone when the membership restarted (days dropped)', () => {
    const r = evaluateCelebration({ streak: 2, plusDays: 4, ...state(0, 180) });
    expect(r.celebration).toBeNull();
    expect(r.next).toEqual(state(0, 0));
  });

  it('resets the Plus milestone when the learner is no longer a paid member', () => {
    const r = evaluateCelebration({ streak: 2, plusDays: null, ...state(0, 90) });
    expect(r.celebration).toBeNull();
    expect(r.next).toEqual(state(0, 0));
  });

  it('a skipped streak tier gives one celebration, not several', () => {
    const r = evaluateCelebration({ streak: 100, plusDays: null, ...state(14) });
    expect(r.celebration).toEqual({ kind: 'streak', milestone: 70 });
    expect(r.next).toEqual(state(70, 0));
  });

  it('keeps going every year after 365 days', () => {
    const r = evaluateCelebration({ streak: 730, plusDays: null, ...state(365) });
    expect(r.celebration).toEqual({ kind: 'streak', milestone: 730 });
  });
});
