import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CancelJob, CreateExpressJob, type JobView } from '@househelp/contracts';
import { CurrentUser, Policy, Roles } from '../auth/decorators';
import type { AuthUser } from '../auth/jwt.strategy';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { JobsService } from './jobs.service';

@ApiTags('jobs')
@Controller('jobs')
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Roles('CUSTOMER')
  @Post('express')
  createExpress(
    @Body(new ZodValidationPipe(CreateExpressJob)) dto: CreateExpressJob,
    @CurrentUser() user: AuthUser,
  ): Promise<JobView> {
    return this.jobs.createExpress(user.userId, dto);
  }

  @Roles('CUSTOMER')
  @Get()
  list(@CurrentUser() user: AuthUser): Promise<JobView[]> {
    return this.jobs.listForCustomer(user.userId);
  }

  /** Customer, the assigned provider, or ops — decided by `can()` on the loaded row. */
  @Policy('job:read')
  @Get(':id')
  get(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<JobView> {
    return this.jobs.get(id, user);
  }

  @Roles('CUSTOMER')
  @Post(':id/cancel')
  @HttpCode(HttpStatus.NO_CONTENT)
  async cancel(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body(new ZodValidationPipe(CancelJob)) dto: CancelJob,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    await this.jobs.cancelByCustomer(id, user, dto);
  }
}
