import { z } from 'zod';
import { Uuid } from './primitives';
import { RatingDirection } from './enums';

/**
 * §13 / PRD §12. Blind until both sides submit or 7 days pass — that is the
 * anti-retaliation mechanic, and it is why a rating you cannot see yet still
 * returns `null` rather than being omitted.
 */
export const JobRatingsView = z.object({
  jobId: Uuid,
  mine: z
    .object({
      direction: RatingDirection,
      stars: z.number().int(),
      wouldRebook: z.boolean().nullable(),
      comment: z.string().nullable(),
    })
    .nullable(),
  /** Null while still blind. Non-null means it is visible to both sides. */
  theirs: z
    .object({
      direction: RatingDirection,
      stars: z.number().int(),
      wouldRebook: z.boolean().nullable(),
      comment: z.string().nullable(),
      visibleAt: z.string().datetime(),
    })
    .nullable(),
});
export type JobRatingsView = z.infer<typeof JobRatingsView>;

/** The public provider card. Deliberately no composite score (§13). */
export const ProviderPublicStats = z.object({
  businessId: Uuid,
  businessName: z.string(),
  wouldRebookPct: z.number().int().nullable(),
  jobsCompleted: z.number().int(),
  reviews: z.array(
    z.object({
      stars: z.number().int(),
      comment: z.string(),
      createdAt: z.string().datetime(),
      reply: z.string().nullable(),
    }),
  ),
});
export type ProviderPublicStats = z.infer<typeof ProviderPublicStats>;

export const ReplyToReview = z.object({
  reply: z.string().min(3).max(1000),
});
export type ReplyToReview = z.infer<typeof ReplyToReview>;

export const DisputeView = z.object({
  id: Uuid,
  jobId: Uuid,
  raisedBy: Uuid,
  reasonCode: z.string(),
  description: z.string(),
  status: z.enum(['OPEN', 'IN_REVIEW', 'RESOLVED']),
  outcome: z.string().nullable(),
  createdAt: z.string().datetime(),
  resolvedAt: z.string().datetime().nullable(),
});
export type DisputeView = z.infer<typeof DisputeView>;
