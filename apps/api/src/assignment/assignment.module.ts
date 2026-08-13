import { Module } from '@nestjs/common';
import { CreditsModule } from '../credits/credits.module';
import { JobsModule } from '../jobs/jobs.module';
import { AssignmentController } from './assignment.controller';
import { AssignmentService } from './assignment.service';
import { RankingService } from './ranking.service';

@Module({
  imports: [CreditsModule, JobsModule],
  controllers: [AssignmentController],
  providers: [AssignmentService, RankingService],
  exports: [AssignmentService, RankingService],
})
export class AssignmentModule {}
