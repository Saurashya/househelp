/**
 * The worker is a second Nest context over the same providers, not a second
 * codebase (§2). It imports the modules it needs from here; only `main.ts` — the
 * HTTP listener — is API-process-only.
 */
export { JobsModule } from './jobs/jobs.module';
export {
  JobStateService,
  type ActorType,
  type LockedJob,
  type TransitionContext,
} from './jobs/job-state.service';
export { CreditsModule } from './credits/credits.module';
export { CreditsService, type CreditMutation, type CreditResult } from './credits/credits.service';
export { NotificationsModule } from './notifications/notifications.module';
export { NotificationsService } from './notifications/notifications.service';
export { CatalogueModule } from './catalogue/catalogue.module';
export { CatalogueService } from './catalogue/catalogue.service';
export { validateEnv } from './config/env';
export { AssignmentModule } from './assignment/assignment.module';
export { AssignmentService } from './assignment/assignment.service';
export { RankingService } from './assignment/ranking.service';
