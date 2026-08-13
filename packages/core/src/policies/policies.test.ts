import { describe, expect, it } from 'vitest';
import {
  customerCancellation,
  customerNoShow,
  hoursBefore,
  providerCancellation,
  providerNoShow,
} from './cancellation';
import { activeStrikeWeight, privilegeFor, privilegeForWeight } from './strikes';

describe('cancellation policy', () => {
  it('is free for a customer cancelling 12h+ ahead', () => {
    expect(customerCancellation(24)).toMatchObject({ strikes: 0, refundProvider: true });
    expect(customerCancellation(12)).toMatchObject({ strikes: 0 });
  });

  it('strikes a customer cancelling inside 12h, and still refunds the provider', () => {
    expect(customerCancellation(11.9)).toMatchObject({ strikes: 1, refundProvider: true });
    expect(customerCancellation(0)).toMatchObject({ strikes: 1, refundProvider: true });
  });

  it('penalises a provider only inside 2h', () => {
    expect(providerCancellation(24)).toMatchObject({ refund: true, penalty: 0 });
    expect(providerCancellation(6)).toMatchObject({ refund: false, penalty: 0 });
    expect(providerCancellation(1)).toMatchObject({ refund: false, penalty: 10 });
  });

  it('treats a no-show worse than any cancellation', () => {
    expect(customerNoShow()).toMatchObject({ strikes: 2, goodwillCredits: 5 });
    expect(providerNoShow()).toMatchObject({ penalty: 25, expressSuspendDays: 7 });
  });

  it('measures hours against the slot, going negative once it starts', () => {
    const start = new Date('2026-08-12T10:00:00Z');
    expect(hoursBefore(start, new Date('2026-08-12T08:00:00Z'))).toBe(2);
    expect(hoursBefore(start, new Date('2026-08-12T11:00:00Z'))).toBe(-1);
  });
});

describe('strike accumulation', () => {
  const now = new Date('2026-08-12T00:00:00Z');
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);

  it('maps weight to privilege at the §12 thresholds', () => {
    expect(privilegeForWeight(0)).toBe('FULL');
    expect(privilegeForWeight(2)).toBe('FULL');
    expect(privilegeForWeight(3)).toBe('QUOTE_ONLY');
    expect(privilegeForWeight(4)).toBe('QUOTE_ONLY');
    expect(privilegeForWeight(5)).toBe('SUSPENDED');
  });

  it('drops to QUOTE_ONLY at 3 strikes inside 60 days', () => {
    const strikes = [1, 20, 45].map((d) => ({ weight: 1, createdAt: daysAgo(d) }));
    expect(activeStrikeWeight(strikes, now)).toBe(3);
    expect(privilegeFor(strikes, now)).toBe('QUOTE_ONLY');
  });

  it('restores FULL once a strike ages past day 60', () => {
    const strikes = [1, 20, 61].map((d) => ({ weight: 1, createdAt: daysAgo(d) }));
    expect(activeStrikeWeight(strikes, now)).toBe(2);
    expect(privilegeFor(strikes, now)).toBe('FULL');
  });

  it('counts a no-show as its full weight', () => {
    const strikes = [
      { weight: 2, createdAt: daysAgo(5) },
      { weight: 1, createdAt: daysAgo(6) },
      { weight: 2, createdAt: daysAgo(7) },
    ];
    expect(privilegeFor(strikes, now)).toBe('SUSPENDED');
  });
});
