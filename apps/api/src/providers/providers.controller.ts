import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  AssignWorker,
  CheckIn,
  CompleteJob,
  RegisterBusiness,
  UpsertWorker,
  Uuid,
  type AssignedWorkerCard,
  type BusinessView,
  type WorkerView,
} from '@househelp/contracts';
import { CurrentUser, Policy, Roles } from '../auth/decorators';
import type { AuthUser } from '../auth/jwt.strategy';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  ProvidersService,
  type CheckActionView,
} from './providers.service';

const PatchBusiness = RegisterBusiness.partial().refine(
  (value) => Object.keys(value).length > 0,
  'at least one field is required',
);
const PatchWorker = UpsertWorker.partial().refine(
  (value) => Object.keys(value).length > 0,
  'at least one field is required',
);

@ApiTags('providers')
@Roles('PROVIDER_ADMIN')
@Controller('provider')
export class ProvidersController {
  constructor(private readonly providers: ProvidersService) {}

  @Post('business')
  registerBusiness(
    @Body(new ZodValidationPipe(RegisterBusiness)) dto: RegisterBusiness,
    @CurrentUser() user: AuthUser,
  ): Promise<BusinessView> {
    return this.providers.registerBusiness(user, dto);
  }

  @Policy('business:manage')
  @Get('business')
  getBusiness(@CurrentUser() user: AuthUser): Promise<BusinessView> {
    return this.providers.getBusiness(user);
  }

  @Policy('business:manage')
  @Patch('business')
  updateBusiness(
    @Body(new ZodValidationPipe(PatchBusiness)) dto: Partial<RegisterBusiness>,
    @CurrentUser() user: AuthUser,
  ): Promise<BusinessView> {
    return this.providers.updateBusiness(user, dto);
  }

  @Policy('business:manage')
  @Get('workers')
  listWorkers(@CurrentUser() user: AuthUser): Promise<WorkerView[]> {
    return this.providers.listWorkers(user);
  }

  @Policy('business:manage')
  @Post('workers')
  createWorker(
    @Body(new ZodValidationPipe(UpsertWorker)) dto: UpsertWorker,
    @CurrentUser() user: AuthUser,
  ): Promise<WorkerView> {
    return this.providers.createWorker(user, dto);
  }

  @Policy('business:manage')
  @Get('workers/:id')
  getWorker(
    @Param('id', new ZodValidationPipe(Uuid)) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<WorkerView> {
    return this.providers.getWorker(user, id);
  }

  @Policy('business:manage')
  @Patch('workers/:id')
  updateWorker(
    @Param('id', new ZodValidationPipe(Uuid)) id: string,
    @Body(new ZodValidationPipe(PatchWorker)) dto: Partial<UpsertWorker>,
    @CurrentUser() user: AuthUser,
  ): Promise<WorkerView> {
    return this.providers.updateWorker(user, id, dto);
  }

  @Policy('business:manage')
  @Delete('workers/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeWorker(
    @Param('id', new ZodValidationPipe(Uuid)) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    await this.providers.removeWorker(user, id);
  }

  @Policy('business:manage')
  @Post('jobs/:id/assign-worker')
  assignWorker(
    @Param('id', new ZodValidationPipe(Uuid)) id: string,
    @Body(new ZodValidationPipe(AssignWorker)) dto: AssignWorker,
    @CurrentUser() user: AuthUser,
  ): Promise<WorkerView> {
    return this.providers.assignWorker(user, id, dto);
  }

  @Policy('business:manage')
  @Post('jobs/:id/check-in')
  checkIn(
    @Param('id', new ZodValidationPipe(Uuid)) id: string,
    @Body(new ZodValidationPipe(CheckIn)) dto: CheckIn,
    @CurrentUser() user: AuthUser,
  ): Promise<CheckActionView> {
    return this.providers.checkIn(user, id, dto);
  }

  @Policy('business:manage')
  @Post('jobs/:id/check-out')
  checkOut(
    @Param('id', new ZodValidationPipe(Uuid)) id: string,
    @Body(new ZodValidationPipe(CheckIn)) dto: CheckIn,
    @CurrentUser() user: AuthUser,
  ): Promise<CheckActionView> {
    return this.providers.checkOut(user, id, dto);
  }

  @Policy('business:manage')
  @Post('jobs/:id/complete')
  @HttpCode(HttpStatus.NO_CONTENT)
  async complete(
    @Param('id', new ZodValidationPipe(Uuid)) id: string,
    @Body(new ZodValidationPipe(CompleteJob)) dto: CompleteJob,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    await this.providers.complete(user, id, dto);
  }
}

@ApiTags('jobs')
@Controller('jobs')
export class ProviderWorkerCardController {
  constructor(private readonly providers: ProvidersService) {}

  @Policy('job:read')
  @Get(':id/worker-card')
  workerCard(
    @Param('id', new ZodValidationPipe(Uuid)) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<AssignedWorkerCard> {
    return this.providers.workerCard(user, id);
  }
}
