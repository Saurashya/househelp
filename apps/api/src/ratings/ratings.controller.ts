import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  RaiseDispute,
  ReplyToReview,
  ResolveDispute,
  SubmitRating,
  type DisputeView,
  type JobRatingsView,
  type ProviderPublicStats,
} from '@househelp/contracts';
import { CurrentUser, Roles } from '../auth/decorators';
import type { AuthUser } from '../auth/jwt.strategy';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { DisputesService } from './disputes.service';
import { RatingsService } from './ratings.service';

@ApiTags('ratings')
@Controller()
export class RatingsController {
  constructor(
    private readonly ratings: RatingsService,
    private readonly disputes: DisputesService,
  ) {}

  @Post('jobs/:id/rate')
  @HttpCode(HttpStatus.NO_CONTENT)
  async rate(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body(new ZodValidationPipe(SubmitRating)) dto: SubmitRating,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    await this.ratings.rate(id, user, dto);
  }

  @Get('jobs/:id/ratings')
  forJob(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<JobRatingsView> {
    return this.ratings.forJob(id, user);
  }

  @Post('jobs/:id/dispute')
  dispute(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body(new ZodValidationPipe(RaiseDispute)) dto: RaiseDispute,
    @CurrentUser() user: AuthUser,
  ): Promise<DisputeView> {
    return this.disputes.raise(id, user, dto);
  }

  @Get('providers/:id/stats')
  providerStats(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ): Promise<ProviderPublicStats> {
    return this.ratings.providerStats(id);
  }

  @Roles('PROVIDER_ADMIN')
  @Post('ratings/:id/reply')
  @HttpCode(HttpStatus.NO_CONTENT)
  async reply(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body(new ZodValidationPipe(ReplyToReview)) dto: ReplyToReview,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    await this.ratings.replyToReview(id, user, dto);
  }

  @Roles('OPS', 'SUPERADMIN')
  @Post('admin/disputes/:id/resolve')
  resolve(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body(new ZodValidationPipe(ResolveDispute)) dto: ResolveDispute,
    @CurrentUser() user: AuthUser,
  ): Promise<DisputeView> {
    return this.disputes.resolve(id, dto, user.userId);
  }
}
