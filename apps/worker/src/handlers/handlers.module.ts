import { Module } from '@nestjs/common';
import {
  AssignmentModule,
  CreditsModule,
  JobsModule,
  NotificationsModule,
} from '@househelp/api';
import { AssignmentHandlers } from './assignment.handlers';
import { CreditsHandlers } from './credits.handlers';

/**
 * Handlers are the worker's only surface. They own no logic — they translate a
 * queue message into a call on the same service the API uses (§2).
 */
@Module({
  imports: [AssignmentModule, CreditsModule, JobsModule, NotificationsModule],
  providers: [AssignmentHandlers, CreditsHandlers],
})
export class HandlersModule {}
