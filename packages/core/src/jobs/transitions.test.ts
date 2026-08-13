import { describe, expect, it } from 'vitest';
import { ALLOWED, assertTransition, canTransition, isTerminal } from './transitions';
import { DomainError } from '../errors';

describe('job state machine', () => {
  it('walks the happy express path', () => {
    const path = [
      'DRAFT',
      'REQUESTED',
      'ASSIGNING',
      'ASSIGNED',
      'EN_ROUTE',
      'IN_PROGRESS',
      'COMPLETED',
      'CLOSED',
    ] as const;
    for (let i = 0; i < path.length - 1; i++) {
      expect(canTransition(path[i]!, path[i + 1]!)).toBe(true);
    }
  });

  it('walks the happy quote path', () => {
    const path = ['DRAFT', 'POSTED', 'BIDDING', 'AWARDED', 'ASSIGNED'] as const;
    for (let i = 0; i < path.length - 1; i++) {
      expect(canTransition(path[i]!, path[i + 1]!)).toBe(true);
    }
  });

  it('rejects a skipped step', () => {
    expect(() => assertTransition('REQUESTED', 'COMPLETED')).toThrow(DomainError);
    try {
      assertTransition('REQUESTED', 'COMPLETED');
    } catch (e) {
      expect((e as DomainError).code).toBe('INVALID_TRANSITION');
      expect((e as DomainError).message).toBe('REQUESTED → COMPLETED');
    }
  });

  it('cannot leave a terminal state', () => {
    for (const s of ['CLOSED', 'EXPIRED', 'ASSIGNMENT_FAILED', 'NO_SHOW_PROVIDER'] as const) {
      expect(isTerminal(s)).toBe(true);
      expect(() => assertTransition(s, 'ASSIGNED')).toThrow(DomainError);
    }
  });

  it('cannot cancel work already in progress — that is a dispute', () => {
    expect(canTransition('IN_PROGRESS', 'CANCELLED_BY_CUSTOMER')).toBe(false);
    expect(canTransition('IN_PROGRESS', 'DISPUTED')).toBe(true);
  });

  it('every target status is itself a known state', () => {
    const known = new Set(Object.keys(ALLOWED));
    for (const targets of Object.values(ALLOWED)) {
      for (const t of targets) expect(known.has(t)).toBe(true);
    }
  });
});
