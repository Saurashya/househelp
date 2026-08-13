import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module';
import { ProviderWorkerCardController, ProvidersController } from './providers.controller';
import { ProvidersService } from './providers.service';

@Module({
  imports: [JobsModule],
  controllers: [ProvidersController, ProviderWorkerCardController],
  providers: [ProvidersService],
  exports: [ProvidersService],
})
export class ProvidersModule {}
