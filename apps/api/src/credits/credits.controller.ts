import { randomUUID } from 'node:crypto';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  AdjustCredits,
  ApproveTopup,
  CreateTopup,
  RejectTopup,
  type CreditBalanceView,
} from '@househelp/contracts';
import { idempotency } from '@househelp/core';
import { CurrentUser, Roles } from '../auth/decorators';
import type { AuthUser } from '../auth/jwt.strategy';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CreditsService, type CreditResult } from './credits.service';

@ApiTags('credits')
@Controller()
export class CreditsController {
  constructor(private readonly credits: CreditsService) {}

  @Roles('OPS', 'SUPERADMIN')
  @Post('admin/credits/adjust')
  adjust(
    @Body(new ZodValidationPipe(AdjustCredits)) dto: AdjustCredits,
    @CurrentUser() user: AuthUser,
  ): Promise<CreditResult> {
    const adjustmentId = randomUUID();
    return this.credits.apply({
      businessId: dto.businessId,
      delta: dto.delta,
      reason: dto.reasonCode,
      actorUserId: user.userId,
      note: dto.note,
      idempotencyKey: idempotency.adminAdjust(adjustmentId),
    });
  }

  @Roles('PROVIDER_ADMIN')
  @Get('provider/credits')
  getBalance(
    @CurrentUser() user: AuthUser,
    @Query('cursor') cursor?: string,
  ): Promise<CreditBalanceView> {
    return this.credits.getBalance(this.requireBusiness(user), cursor);
  }

  @Roles('PROVIDER_ADMIN')
  @Post('provider/topups')
  createTopup(
    @Body(new ZodValidationPipe(CreateTopup)) dto: CreateTopup,
    @CurrentUser() user: AuthUser,
  ): Promise<{ id: string; status: 'PENDING' }> {
    return this.credits.createTopup(this.requireBusiness(user), dto);
  }

  @Roles('OPS', 'SUPERADMIN')
  @Post('admin/topups/:id/approve')
  @HttpCode(HttpStatus.NO_CONTENT)
  async approveTopup(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body(new ZodValidationPipe(ApproveTopup)) dto: ApproveTopup,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    await this.credits.approveTopup(id, dto, user.userId);
  }

  @Roles('OPS', 'SUPERADMIN')
  @Post('admin/topups/:id/reject')
  @HttpCode(HttpStatus.NO_CONTENT)
  async rejectTopup(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body(new ZodValidationPipe(RejectTopup)) dto: RejectTopup,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    await this.credits.rejectTopup(id, dto, user.userId);
  }

  private requireBusiness(user: AuthUser): string {
    if (!user.businessId) throw new ForbiddenException({ code: 'PROVIDER_BUSINESS_REQUIRED' });
    return user.businessId;
  }
}
