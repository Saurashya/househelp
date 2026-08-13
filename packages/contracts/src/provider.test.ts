import { describe, expect, it } from 'vitest';
import { ProviderBidView } from './provider';
import { CreateExpressJob } from './jobs';
import { PaisaString, fromPaisaString, toPaisaString } from './primitives';

/**
 * Blind bidding (PRD Q-4) is a serialisation guarantee, not a UI one. A `select *`
 * refactor is the realistic way a competitor's amount leaks, so the shape itself
 * has to make it unrepresentable (§16).
 */
describe('ProviderBidView', () => {
  it('carries an amount only for the viewer’s own bid', () => {
    const mine = ProviderBidView.parse({
      mine: true,
      id: '3f2504e0-4f89-11d3-9a0c-0305e82c3301',
      amountPaisa: '250000',
      status: 'ACTIVE',
    });
    expect('amountPaisa' in mine).toBe(true);
  });

  it('strips an amount smuggled onto a competitor bid', () => {
    const other = ProviderBidView.parse({
      mine: false,
      id: '3f2504e0-4f89-11d3-9a0c-0305e82c3301',
      status: 'ACTIVE',
      amountPaisa: '999999',
    });
    expect(JSON.stringify(other)).not.toContain('999999');
    expect('amountPaisa' in other).toBe(false);
  });
});

describe('money on the wire', () => {
  it('round-trips paisa through a string without touching a float', () => {
    const big = 9_007_199_254_740_993n; // 2^53 + 1 — a JS number loses this
    expect(fromPaisaString(toPaisaString(big))).toBe(big);
  });

  it('rejects a decimal or a float-shaped amount', () => {
    expect(PaisaString.safeParse('1500').success).toBe(true);
    expect(PaisaString.safeParse('1500.50').success).toBe(false);
    expect(PaisaString.safeParse('1e5').success).toBe(false);
  });
});

describe('CreateExpressJob', () => {
  const valid = {
    serviceId: '3f2504e0-4f89-11d3-9a0c-0305e82c3301',
    scheduledStart: '2026-08-13T04:15:00.000Z',
    address: { lat: 27.7172, lng: 85.324, landmark: 'Near Bir Hospital', ward: '22' },
  };

  it('defaults requiresFemaleWorker to false', () => {
    expect(CreateExpressJob.parse(valid).requiresFemaleWorker).toBe(false);
  });

  it('rejects coordinates outside Nepal — a swapped lat/lng or a default 0,0', () => {
    expect(
      CreateExpressJob.safeParse({ ...valid, address: { ...valid.address, lat: 0, lng: 0 } })
        .success,
    ).toBe(false);
    expect(
      CreateExpressJob.safeParse({
        ...valid,
        address: { ...valid.address, lat: 85.324, lng: 27.7172 },
      }).success,
    ).toBe(false);
  });
});
