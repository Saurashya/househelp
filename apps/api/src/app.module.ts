import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from '@househelp/db';
import { QueueModule } from '@househelp/adapters';
import { validateEnv } from './config/env';
import { HealthModule } from './health/health.module';
import { AuthModule } from './auth/auth.module';
import { CatalogueModule } from './catalogue/catalogue.module';
import { CreditsModule } from './credits/credits.module';
import { JobsModule } from './jobs/jobs.module';
import { ChatModule } from './chat/chat.module';
import { CustomerModule } from './customer/customer.module';
import { AssignmentModule } from './assignment/assignment.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ProvidersModule } from './providers/providers.module';
import { BiddingModule } from './bidding/bidding.module';
import { RatingsModule } from './ratings/ratings.module';
import { JwtAuthGuard, PolicyGuard, RolesGuard } from './auth/guards';

/**
 * The §4 module graph lands sprint by sprint; nothing is scaffolded before it has
 * behaviour.
 *
 * Guards are global and fail closed — a route is authenticated unless it carries
 * @Public(). The TRD shows per-route @UseGuards; global registration is the same
 * policy with one fewer way to forget it.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env'],
      validate: validateEnv,
      cache: true,
    }),
    // Per-IP ceiling, applied only where it belongs — on OTP request (§14.5).
    // Registering ThrottlerGuard globally would cap every endpoint at 10/hour.
    // In-memory storage is fine while single-instance.
    ThrottlerModule.forRoot([{ name: 'otp', ttl: 3_600_000, limit: 10 }]),
    PrismaModule,
    QueueModule,
    NotificationsModule,
    AuthModule,
    CatalogueModule,
    CreditsModule,
    JobsModule,
    AssignmentModule,
    ProvidersModule,
    BiddingModule,
    RatingsModule,
    ChatModule,
    CustomerModule,
    HealthModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: PolicyGuard },
  ],
})
export class AppModule {}
