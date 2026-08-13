import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  AwardBid,
  type CustomerBidView,
  type JobView,
  type LeadView,
  type ProviderBidView,
  SubmitBid,
  Uuid,
} from '@househelp/contracts';
import { CurrentUser, Roles } from '../auth/decorators';
import type { AuthUser } from '../auth/jwt.strategy';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  BiddingService,
  CreateQuoteJobBody,
  type AwardResult,
  type CreateQuoteJobBody as CreateQuoteJobBodyType,
} from './bidding.service';

@ApiTags('jobs')
@Controller('jobs')
export class BiddingJobsController {
  constructor(private readonly bidding: BiddingService) {}

  @Roles('CUSTOMER')
  @Post('quote')
  createQuote(
    @Body(new ZodValidationPipe(CreateQuoteJobBody)) dto: CreateQuoteJobBodyType,
    @CurrentUser() user: AuthUser,
  ): Promise<JobView> {
    return this.bidding.createQuote(user.userId, dto);
  }

  @Roles('CUSTOMER')
  @Get(':id/bids')
  listBids(
    @Param('id', new ZodValidationPipe(Uuid)) jobId: string,
    @CurrentUser() user: AuthUser,
  ): Promise<CustomerBidView[]> {
    return this.bidding.listCustomerBids(jobId, user.userId);
  }

  @Roles('CUSTOMER')
  @Post(':id/award')
  award(
    @Param('id', new ZodValidationPipe(Uuid)) jobId: string,
    @Body(new ZodValidationPipe(AwardBid)) dto: AwardBid,
    @CurrentUser() user: AuthUser,
  ): Promise<AwardResult> {
    return this.bidding.award(jobId, user.userId, user.userId, dto);
  }
}

@ApiTags('provider leads')
@Roles('PROVIDER_ADMIN')
@Controller('provider/leads')
export class ProviderLeadsController {
  constructor(private readonly bidding: BiddingService) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<LeadView[]> {
    return this.bidding.listLeads(this.requireBusiness(user));
  }

  @Get(':jobId/bids')
  listBids(
    @Param('jobId', new ZodValidationPipe(Uuid)) jobId: string,
    @CurrentUser() user: AuthUser,
  ): Promise<ProviderBidView[]> {
    return this.bidding.listProviderBids(jobId, this.requireBusiness(user));
  }

  @Post(':jobId/bid')
  async submit(
    @Param('jobId', new ZodValidationPipe(Uuid)) jobId: string,
    @Body(new ZodValidationPipe(SubmitBid)) dto: SubmitBid,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    await this.bidding.submitBid(jobId, this.requireBusiness(user), dto);
  }

  private requireBusiness(user: AuthUser): string {
    if (!user.businessId) {
      throw new ForbiddenException({ code: 'PROVIDER_BUSINESS_REQUIRED' });
    }
    return user.businessId;
  }
}
