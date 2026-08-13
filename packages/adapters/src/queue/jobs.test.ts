import { describe, expect, it } from 'vitest';
import { ALL_QUEUES, QUEUE } from './jobs';

describe('queue names', () => {
  it('are unique — a duplicate silently steals another handler’s jobs', () => {
    expect(new Set(ALL_QUEUES).size).toBe(ALL_QUEUES.length);
  });

  it('cover every timer the TRD relies on', () => {
    expect(Object.keys(QUEUE)).toEqual(
      expect.arrayContaining([
        'assignmentOffer',
        'assignmentExpire',
        'biddingClose',
        'noShowSweep',
        'qualityRecompute',
        'creditReconcile',
      ]),
    );
  });
});
