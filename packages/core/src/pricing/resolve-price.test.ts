import { describe, expect, it } from 'vitest';
import { kathmanduParts, resolvePrice, type PriceRule } from './resolve-price';

const service = { id: 'svc-1', basePricePaisa: 150_000n }; // Rs 1,500

const rule = (over: Partial<PriceRule> = {}): PriceRule => ({
  id: 'r1',
  serviceId: null,
  label: 'Festival demand +50%',
  multiplier: '1.50',
  activeFrom: new Date('2026-01-01T00:00:00Z'),
  activeTo: null,
  dowMask: 127,
  hourStart: 0,
  hourEnd: 24,
  priority: 0,
  ...over,
});

describe('resolvePrice', () => {
  it('charges base price with no applicable rule', () => {
    const p = resolvePrice(service, new Date('2026-08-12T04:00:00Z'), []);
    expect(p.total).toBe(150_000n);
    expect(p.multiplier).toBe('1.00');
    expect(p.ruleLabel).toBeNull();
  });

  it('applies the surge and surfaces the label', () => {
    const p = resolvePrice(service, new Date('2026-08-12T04:00:00Z'), [rule()]);
    expect(p.total).toBe(225_000n);
    expect(p.ruleLabel).toBe('Festival demand +50%');
  });

  it('caps the multiplier at 1.50 (PRD §5.1)', () => {
    const p = resolvePrice(service, new Date('2026-08-12T04:00:00Z'), [
      rule({ multiplier: '3.00' }),
    ]);
    expect(p.multiplier).toBe('1.50');
    expect(p.total).toBe(225_000n);
  });

  it('takes the highest-priority rule', () => {
    const p = resolvePrice(service, new Date('2026-08-12T04:00:00Z'), [
      rule({ id: 'low', multiplier: '1.10', label: 'low', priority: 0 }),
      rule({ id: 'high', multiplier: '1.30', label: 'high', priority: 5 }),
    ]);
    expect(p.multiplier).toBe('1.30');
    expect(p.ruleLabel).toBe('high');
  });

  it('ignores a rule scoped to another service', () => {
    const p = resolvePrice(service, new Date('2026-08-12T04:00:00Z'), [
      rule({ serviceId: 'other-svc' }),
    ]);
    expect(p.total).toBe(150_000n);
  });

  it('rounds half-up in integer paisa, never in floats', () => {
    // 1 paisa × 1.25 = 1.25 paisa → 1; 3 × 1.25 = 3.75 → 4
    expect(resolvePrice({ id: 's', basePricePaisa: 1n }, new Date('2026-08-12T04:00:00Z'), [
      rule({ multiplier: '1.25' }),
    ]).total).toBe(1n);
    expect(resolvePrice({ id: 's', basePricePaisa: 3n }, new Date('2026-08-12T04:00:00Z'), [
      rule({ multiplier: '1.25' }),
    ]).total).toBe(4n);
  });

  it('survives amounts a float would lose', () => {
    const huge = 9_007_199_254_740_993n; // 2^53 + 1
    const p = resolvePrice({ id: 's', basePricePaisa: huge }, new Date('2026-08-12T04:00:00Z'), []);
    expect(p.total).toBe(huge);
  });
});

describe('Asia/Kathmandu UTC+05:45 boundaries', () => {
  it('reads wall-clock parts at the +05:45 offset', () => {
    // 18:15 UTC on Tuesday is 00:00 Wednesday in Kathmandu.
    expect(kathmanduParts(new Date('2026-08-11T18:14:00Z'))).toEqual({ dowBit: 1, hour: 23 });
    expect(kathmanduParts(new Date('2026-08-11T18:15:00Z'))).toEqual({ dowBit: 2, hour: 0 });
  });

  it('resolves an hour window against Kathmandu time, not UTC', () => {
    // Night surge 22:00–24:00 KTM = 16:15–18:15 UTC.
    const night = rule({ hourStart: 22, hourEnd: 24, multiplier: '1.20', label: 'Night' });
    const inside = resolvePrice(service, new Date('2026-08-11T16:20:00Z'), [night]);
    const outside = resolvePrice(service, new Date('2026-08-11T18:20:00Z'), [night]);
    expect(inside.multiplier).toBe('1.20');
    expect(outside.multiplier).toBe('1.00');
  });

  it('resolves the day-of-week mask against Kathmandu time, not UTC', () => {
    // Wednesday-only rule. 18:20 UTC Tuesday is already Wednesday in Kathmandu.
    const wed = rule({ dowMask: 1 << 2, multiplier: '1.10', label: 'Wed' });
    expect(resolvePrice(service, new Date('2026-08-11T18:20:00Z'), [wed]).multiplier).toBe('1.10');
    expect(resolvePrice(service, new Date('2026-08-11T18:10:00Z'), [wed]).multiplier).toBe('1.00');
  });
});
