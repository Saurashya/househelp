/**
 * §8 key conventions — a spec, not a suggestion. Charge and refund keys are
 * distinct and each is unique, so a job can never be double-charged or
 * double-refunded no matter how many times a retry or an impatient admin fires.
 *
 * Never hand-build one of these strings at a call site; add a builder here.
 */
export const idempotency = {
  signupGrant: (businessId: string) => `grant:signup:${businessId}`,
  /** Express charge and quote-award charge share one key — a job charges once. */
  jobCharge: (jobId: string) => `job:${jobId}:charge`,
  noShowRefund: (jobId: string) => `job:${jobId}:refund:no_show`,
  fakeJobRefund: (jobId: string) => `job:${jobId}:refund:fake`,
  lateCancelPenalty: (jobId: string) => `job:${jobId}:penalty:late_cancel`,
  noShowPenalty: (jobId: string) => `job:${jobId}:penalty:no_show`,
  leakagePenalty: (jobId: string) => `job:${jobId}:penalty:leakage`,
  topup: (topupRequestId: string) => `topup:${topupRequestId}`,
  adminAdjust: (adjustmentId: string) => `admin:${adjustmentId}`,
  grantExpiry: (businessId: string, period: string) => `grant:expiry:${businessId}:${period}`,
} as const;

export type IdempotencyKey = ReturnType<(typeof idempotency)[keyof typeof idempotency]>;
