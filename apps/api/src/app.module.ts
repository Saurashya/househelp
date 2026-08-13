import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '@househelp/db';
import { validateEnv } from './config/env';
import { HealthModule } from './health/health.module';

/**
 * Sprint 1 skeleton. The §4 module graph (Auth, Users, Providers, Catalogue, Jobs,
 * Assignment, Bidding, Credits, Ratings, Quality, Files, Notifications, Admin) lands
 * sprint by sprint — nothing is scaffolded here before it has behaviour.
 */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv, cache: true }),
    PrismaModule,
    HealthModule,
  ],
})
export class AppModule {}
