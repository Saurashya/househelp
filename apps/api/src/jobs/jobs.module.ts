import { Module } from '@nestjs/common';
import { CatalogueModule } from '../catalogue/catalogue.module';
import { JobStateService } from './job-state.service';
import { JobsController } from './jobs.controller';
import { JobsService } from './jobs.service';

@Module({
  imports: [CatalogueModule],
  controllers: [JobsController],
  providers: [JobStateService, JobsService],
  // AssignmentModule drives the state machine from the cascade (§9).
  exports: [JobStateService],
})
export class JobsModule {}
