import { describe, expect, it } from 'vitest';
import { creditCostFor } from './bands';
import { idempotency } from './idempotency';

describe('creditCostFor', () => {
  it('prices each band by its upper bound, exclusive', () => {
    expect(creditCostFor(0n)).toBe(5);
    expect(creditCostFor(199_999n)).toBe(5);
    expect(creditCostFor(200_000n)).toBe(10); // Rs 2,000 exactly falls in the next band
    expect(creditCostFor(499_999n)).toBe(10);
    expect(creditCostFor(500_000n)).toBe(25);
    expect(creditCostFor(1_499_999n)).toBe(25);
    expect(creditCostFor(1_500_000n)).toBe(50);
    expect(creditCostFor(999_999_999n)).toBe(50);
  });
});

describe('idempotency keys', () => {
  it('keeps charge and refund keys distinct for one job', () => {
    const job = 'a1b2';
    const keys = [
      idempotency.jobCharge(job),
      idempotency.noShowRefund(job),
      idempotency.fakeJobRefund(job),
      idempotency.lateCancelPenalty(job),
      idempotency.noShowPenalty(job),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('is stable — the same input always yields the same key', () => {
    expect(idempotency.jobCharge('x')).toBe('job:x:charge');
    expect(idempotency.jobCharge('x')).toBe(idempotency.jobCharge('x'));
    expect(idempotency.topup('t1')).toBe('topup:t1');
    expect(idempotency.signupGrant('b1')).toBe('grant:signup:b1');
  });
});
