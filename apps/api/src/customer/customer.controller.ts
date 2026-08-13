import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  CreateSubscription,
  RaiseSos,
  RebookJob,
  SaveAddress,
  SubmitIdDocument,
  type CustomerProfileView,
  type JobView,
  type SavedAddressView,
  type SubscriptionView,
} from '@househelp/contracts';
import { CurrentUser, Policy, Roles } from '../auth/decorators';
import type { AuthUser } from '../auth/jwt.strategy';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CustomerService } from './customer.service';

@ApiTags('customer')
@Roles('CUSTOMER')
@Controller()
export class CustomerController {
  constructor(private readonly customer: CustomerService) {}

  @Get('me')
  profile(@CurrentUser() user: AuthUser): Promise<CustomerProfileView> {
    return this.customer.profile(user.userId);
  }

  @Post('me/id-document')
  @HttpCode(HttpStatus.NO_CONTENT)
  async submitId(
    @Body(new ZodValidationPipe(SubmitIdDocument)) dto: SubmitIdDocument,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    await this.customer.submitIdDocument(user.userId, dto);
  }

  @Get('me/addresses')
  addresses(@CurrentUser() user: AuthUser): Promise<SavedAddressView[]> {
    return this.customer.listAddresses(user.userId);
  }

  @Post('me/addresses')
  saveAddress(
    @Body(new ZodValidationPipe(SaveAddress)) dto: SaveAddress,
    @CurrentUser() user: AuthUser,
  ): Promise<SavedAddressView> {
    return this.customer.saveAddress(user.userId, dto);
  }

  @Delete('me/addresses/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteAddress(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    await this.customer.deleteAddress(user.userId, id);
  }

  /** Ownership is decided inside, by the same `can()` the GET uses. */
  @Policy('job:read')
  @Post('jobs/:id/rebook')
  rebook(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body(new ZodValidationPipe(RebookJob)) dto: RebookJob,
    @CurrentUser() user: AuthUser,
  ): Promise<JobView> {
    return this.customer.rebook(id, user, dto);
  }

  @Get('me/subscriptions')
  subscriptions(@CurrentUser() user: AuthUser): Promise<SubscriptionView[]> {
    return this.customer.listSubscriptions(user.userId);
  }

  @Post('me/subscriptions')
  createSubscription(
    @Body(new ZodValidationPipe(CreateSubscription)) dto: CreateSubscription,
    @CurrentUser() user: AuthUser,
  ): Promise<SubscriptionView> {
    return this.customer.createSubscription(user.userId, dto);
  }

  @Delete('me/subscriptions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async cancelSubscription(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    await this.customer.cancelSubscription(user.userId, id);
  }
}

/**
 * SOS is not customer-only: a worker's dispatcher must be able to raise one too
 * (PRD §10.2), so it sits outside the @Roles('CUSTOMER') controller above.
 */
@ApiTags('sos')
@Controller('sos')
export class SosController {
  constructor(private readonly customer: CustomerService) {}

  @Post()
  raise(
    @Body(new ZodValidationPipe(RaiseSos)) dto: RaiseSos,
    @CurrentUser() user: AuthUser,
  ): Promise<{ id: string }> {
    return this.customer.raiseSos(user.userId, dto);
  }
}
