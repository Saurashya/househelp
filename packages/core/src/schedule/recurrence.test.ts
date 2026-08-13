import { describe, expect, it } from 'vitest';
import { advance, kathmanduLocalParts, nextOccurrence } from './recurrence';

/** 2026-08-13T04:00:00Z is 09:45 on Thursday in Kathmandu (UTC+05:45). */
const now = new Date('2026-08-13T04:00:00.000Z');

describe('kathmanduLocalParts', () => {
  it('reads the Kathmandu wall clock, not the server one', () => {
    expect(kathmanduLocalParts(now)).toEqual({ weekday: 4, hour: 9, minute: 45 });
  });

  it('crosses the date boundary at the +05:45 offset', () => {
    // 18:30Z is 00:15 the next day in Kathmandu — Friday, not Thursday.
    expect(kathmanduLocalParts(new Date('2026-08-13T18:30:00.000Z'))).toEqual({
      weekday: 5,
      hour: 0,
      minute: 15,
    });
  });
});

describe('nextOccurrence', () => {
  it('finds a later slot on the same day', () => {
    // Thursday 14:00 local = 08:15Z.
    expect(nextOccurrence(4, '14:00', now).toISOString()).toBe('2026-08-13T08:15:00.000Z');
  });

  it('rolls to next week when the slot has already passed today', () => {
    expect(nextOccurrence(4, '09:00', now).toISOString()).toBe('2026-08-20T03:15:00.000Z');
  });

  it('treats the exact current minute as gone, not as now', () => {
    expect(nextOccurrence(4, '09:45', now).toISOString()).toBe('2026-08-20T04:00:00.000Z');
  });

  it('walks forward to a later weekday', () => {
    // Thursday → Saturday is two days on.
    expect(nextOccurrence(6, '08:00', now).toISOString()).toBe('2026-08-15T02:15:00.000Z');
  });
});

describe('advance', () => {
  it('steps by one or two weeks', () => {
    expect(advance(now, 'WEEKLY').toISOString()).toBe('2026-08-20T04:00:00.000Z');
    expect(advance(now, 'BIWEEKLY').toISOString()).toBe('2026-08-27T04:00:00.000Z');
  });
});
