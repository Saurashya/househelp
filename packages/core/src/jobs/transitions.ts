import type { JobStatus } from '@househelp/contracts';
import { DomainError } from '../errors';

/**
 * The whole state machine (§5). `JobStateService.transition()` is the only code
 * permitted to write `jobs.status`, and every transition writes a `job_events`
 * row in the same transaction.
 */
export const ALLOWED: Record<JobStatus, readonly JobStatus[]> = {
  DRAFT: ['REQUESTED', 'POSTED'],
  REQUESTED: ['ASSIGNING', 'CANCELLED_BY_CUSTOMER'],
  ASSIGNING: ['ASSIGNED', 'ASSIGNMENT_FAILED', 'CANCELLED_BY_CUSTOMER'],
  POSTED: ['BIDDING', 'EXPIRED', 'CANCELLED_BY_CUSTOMER'],
  BIDDING: ['AWARDED', 'EXPIRED', 'CANCELLED_BY_CUSTOMER'],
  AWARDED: ['ASSIGNED', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_PROVIDER'],
  ASSIGNED: [
    'EN_ROUTE',
    'CANCELLED_BY_CUSTOMER',
    'CANCELLED_BY_PROVIDER',
    'NO_SHOW_PROVIDER',
  ],
  EN_ROUTE: ['IN_PROGRESS', 'NO_SHOW_CUSTOMER', 'NO_SHOW_PROVIDER', 'CANCELLED_BY_CUSTOMER'],
  IN_PROGRESS: ['COMPLETED', 'DISPUTED'],
  COMPLETED: ['DISPUTED', 'CLOSED'],
  DISPUTED: ['CLOSED'],
  ASSIGNMENT_FAILED: [],
  EXPIRED: [],
  CLOSED: [],
  CANCELLED_BY_CUSTOMER: [],
  CANCELLED_BY_PROVIDER: [],
  NO_SHOW_CUSTOMER: [],
  NO_SHOW_PROVIDER: [],
};

export function canTransition(from: JobStatus, to: JobStatus): boolean {
  return (ALLOWED[from] ?? []).includes(to);
}

export function assertTransition(from: JobStatus, to: JobStatus): void {
  if (!canTransition(from, to)) {
    throw new DomainError('INVALID_TRANSITION', `${from} → ${to}`);
  }
}

/** A job in a terminal state is done forever — no reopening, no ops override. */
export const isTerminal = (s: JobStatus): boolean => (ALLOWED[s] ?? []).length === 0;
