/**
 * Every queue name in the system, in one place. Timers are everywhere in this
 * design — 10-minute offer expiry, 12-hour bid windows, no-show sweeps — and a
 * typo in a queue name is a job that silently never runs.
 */
export const QUEUE = {
  /** §9.2 cascade. */
  assignmentStart: 'assignment.start',
  assignmentOffer: 'assignment.offer',
  assignmentExpire: 'assignment.expire',
  /** §10 quote lane. */
  biddingClose: 'bidding.close',
  /** §12 — creates an ops queue item, never an automatic penalty. */
  noShowSweep: 'job.noshow.sweep',
  /** §13 nightly. */
  qualityRecompute: 'quality.recompute',
  /** §8 invariant 4 — asserts balance == SUM(delta) and alerts loudly. */
  creditReconcile: 'credits.reconcile',
  /** §19 outbox drain. */
  smsDispatch: 'sms.dispatch',
} as const;

export type QueueName = (typeof QUEUE)[keyof typeof QUEUE];

export const ALL_QUEUES: readonly QueueName[] = Object.values(QUEUE);
