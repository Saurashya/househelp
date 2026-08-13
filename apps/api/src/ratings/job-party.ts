import { ForbiddenException } from '@nestjs/common';
import type { RatingDirection } from '@househelp/contracts';
import { can, type PolicyAction } from '../auth/policy/can';
import type { AuthUser } from '../auth/jwt.strategy';
import type { LockedJob } from '../jobs/job-state.service';

/**
 * §14.5: ownership is decided here, once the row is loaded — `job:rate` and
 * `job:dispute` are "ownership decided later" in the guard, so the coarse pass let
 * everyone through.
 */
export function assertPolicy(job: LockedJob, user: AuthUser, action: PolicyAction): void {
  if (
    !can(user, action, {
      params: { id: job.id },
      ownerUserId: job.customerId,
      ...(job.assignedBusinessId ? { ownerBusinessId: job.assignedBusinessId } : {}),
    })
  ) {
    throw new ForbiddenException();
  }
}

/**
 * Which side of the job the caller is. Ops passes `can()` but has no side, so it
 * cannot rate or raise — it arbitrates instead.
 */
export function directionFor(job: LockedJob, user: AuthUser): RatingDirection {
  if (job.customerId === user.userId) return 'C2P';
  if (user.businessId && job.assignedBusinessId === user.businessId) return 'P2C';
  throw new ForbiddenException({ code: 'NOT_A_JOB_PARTY' });
}
