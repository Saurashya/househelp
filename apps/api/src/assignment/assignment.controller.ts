import { Controller, ForbiddenException, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Uuid, type OfferView } from '@househelp/contracts';
import { CurrentUser, Policy, Roles } from '../auth/decorators';
import type { AuthUser } from '../auth/jwt.strategy';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AssignmentService, type AcceptResult } from './assignment.service';

@ApiTags('provider offers')
@Roles('PROVIDER_ADMIN')
@Policy('offer:accept')
@Controller('provider/offers')
export class AssignmentController {
  constructor(private readonly assignment: AssignmentService) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<OfferView[]> {
    return this.assignment.listOffers(this.requireBusiness(user));
  }

  @Post(':jobId/accept')
  accept(
    @Param('jobId', new ZodValidationPipe(Uuid)) jobId: string,
    @CurrentUser() user: AuthUser,
  ): Promise<AcceptResult> {
    return this.assignment.accept(jobId, this.requireBusiness(user), user.userId);
  }

  @Post(':jobId/decline')
  @HttpCode(HttpStatus.NO_CONTENT)
  async decline(
    @Param('jobId', new ZodValidationPipe(Uuid)) jobId: string,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    await this.assignment.decline(jobId, this.requireBusiness(user));
  }

  private requireBusiness(user: AuthUser): string {
    if (!user.businessId) throw new ForbiddenException({ code: 'PROVIDER_BUSINESS_REQUIRED' });
    return user.businessId;
  }
}
