import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  MessageEvent,
  Param,
  ParseUUIDPipe,
  Post,
  Sse,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { map, startWith, type Observable } from 'rxjs';
import { CancelJob, CreateExpressJob, type JobView } from '@househelp/contracts';
import { CurrentUser, Policy, Roles } from '../auth/decorators';
import type { AuthUser } from '../auth/jwt.strategy';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { JobEventsService } from './job-events.service';
import { JobsService } from './jobs.service';

@ApiTags('jobs')
@Controller('jobs')
export class JobsController {
  constructor(
    private readonly jobs: JobsService,
    private readonly events: JobEventsService,
  ) {}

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

  /**
   * §17. The `job:read` policy is checked eagerly here rather than lazily like the
   * GET, because an SSE stream stays open — authorising it after the first frame
   * would leak every subsequent transition to whoever opened the socket.
   */
  @Policy('job:read')
  @Sse(':id/stream')
  async stream(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<Observable<MessageEvent>> {
    await this.jobs.get(id, user);

    return this.events.forJob(id).pipe(
      map(
        (e): MessageEvent => ({
          data: { type: 'status', jobId: e.jobId, status: e.status, at: e.at.toISOString() },
        }),
      ),
      startWith({ data: { type: 'connected' } } satisfies MessageEvent),
    );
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
