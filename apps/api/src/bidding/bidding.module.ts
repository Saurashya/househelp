import { Module } from '@nestjs/common';
import { AssignmentModule } from '../assignment/assignment.module';
import { CreditsModule } from '../credits/credits.module';
import { JobsModule } from '../jobs/jobs.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { BiddingJobsController, ProviderLeadsController } from './bidding.controller';
import { BiddingService } from './bidding.service';

@Module({
  imports: [AssignmentModule, CreditsModule, JobsModule, NotificationsModule],
  controllers: [BiddingJobsController, ProviderLeadsController],
  providers: [BiddingService],
  exports: [BiddingService],
})
export class BiddingModule {}
