import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { QueueService } from './queue.service';

@Global()
@Module({
  providers: [
    {
      provide: QueueService,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new QueueService(config.getOrThrow<string>('DATABASE_URL')),
    },
  ],
  exports: [QueueService],
})
export class QueueModule {}
