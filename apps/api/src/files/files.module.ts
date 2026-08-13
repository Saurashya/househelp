import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { LocalDiskStorage, keyFromBase64 } from '@househelp/adapters';
import { PrismaModule } from '@househelp/db';
import { JwtAuthGuard, PolicyGuard } from '../auth/guards';
import { FILE_STORAGE } from './files.constants';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';

@Module({
  imports: [ConfigModule, PrismaModule],
  controllers: [FilesController],
  providers: [
    JwtAuthGuard,
    PolicyGuard,
    FilesService,
    {
      provide: FILE_STORAGE,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new LocalDiskStorage(
          config.getOrThrow<string>('STORAGE_ROOT'),
          keyFromBase64(config.getOrThrow<string>('FILE_ENC_KEY')),
        ),
    },
  ],
  exports: [FilesService],
})
export class FilesModule {}

