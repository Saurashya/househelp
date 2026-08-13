import { Module } from '@nestjs/common';
import { CreditsModule } from '../credits/credits.module';
import { JobsModule } from '../jobs/jobs.module';
import { DisputesService } from './disputes.service';
import { RatingsController } from './ratings.controller';
import { RatingsService } from './ratings.service';
import { StrikesService } from './strikes.service';

@Module({
  imports: [CreditsModule, JobsModule],
  controllers: [RatingsController],
  providers: [RatingsService, DisputesService, StrikesService],
  exports: [RatingsService, DisputesService, StrikesService],
})
export class RatingsModule {}
