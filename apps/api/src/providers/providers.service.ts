import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  PreconditionFailedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { encryptBuffer, keyFromBase64 } from '@househelp/adapters';
import {
  isExclusionViolation,
  isUniqueViolation,
  TransactionHost,
} from '@househelp/db';
import type { Prisma } from '@househelp/db';
import type {
  AssignedWorkerCard,
  AssignWorker,
  BusinessView,
  CheckIn,
  CompleteJob,
  RegisterBusiness,
  WorkerView,
  UpsertWorker,
} from '@househelp/contracts';
import type { Env } from '../config/env';
import { can } from '../auth/policy/can';
import type { AuthUser } from '../auth/jwt.strategy';
import { JobStateService, type LockedJob } from '../jobs/job-state.service';

interface BusinessOwnerRow {
  id: string;
  owner_user_id: string;
}

interface BusinessViewRow {
  id: string;
  legal_name: string;
  status: BusinessView['status'];
  service_radius_m: number;
  express_suspended_until: Date | null;
  service_ids: string[];
  would_rebook_pct: number | null;
  jobs_completed: number;
  created_at: Date;
}

interface WorkerRow {
  id: string;
  first_name: string;
  last_initial: string;
  gender: WorkerView['gender'];
  photo_url: string | null;
  active: boolean;
  id_on_file: boolean;
}

interface CheckActionRow {
  id: string;
  job_id: string;
  client_id: string;
  type: 'CHECK_IN' | 'CHECK_OUT';
  occurred_at: Date;
  server_received_at: Date;
}

export interface CheckActionView {
  id: string;
  jobId: string;
  clientId: string;
  type: 'CHECK_IN' | 'CHECK_OUT';
  occurredAt: string;
  serverReceivedAt: string;
}

const toBusinessView = (row: BusinessViewRow): BusinessView => ({
  id: row.id,
  legalName: row.legal_name,
  status: row.status,
  serviceRadiusM: row.service_radius_m,
  expressSuspendedUntil: row.express_suspended_until?.toISOString() ?? null,
  serviceIds: row.service_ids,
  wouldRebookPct: row.would_rebook_pct,
  jobsCompleted: row.jobs_completed,
  createdAt: row.created_at.toISOString(),
});

const toWorkerView = (row: WorkerRow): WorkerView => ({
  id: row.id,
  firstName: row.first_name,
  lastInitial: row.last_initial,
  gender: row.gender,
  photoUrl: row.photo_url,
  active: row.active,
  idOnFile: row.id_on_file,
});

const toCheckActionView = (row: CheckActionRow): CheckActionView => ({
  id: row.id,
  jobId: row.job_id,
  clientId: row.client_id,
  type: row.type,
  occurredAt: row.occurred_at.toISOString(),
  serverReceivedAt: row.server_received_at.toISOString(),
});

@Injectable()
export class ProvidersService {
  private readonly idEncryptionKey: Buffer;

  constructor(
    private readonly txHost: TransactionHost,
    private readonly jobState: JobStateService,
    config: ConfigService<Env, true>,
  ) {
    this.idEncryptionKey = keyFromBase64(config.getOrThrow('FILE_ENC_KEY'));
  }

  async registerBusiness(user: AuthUser, dto: RegisterBusiness): Promise<BusinessView> {
    let businessId: string;
    try {
      businessId = await this.txHost.run(async () => {
        const db = this.txHost.db;
        await db.$queryRaw<{ id: string }[]>`
          select id from users where id = ${user.userId}::uuid for update`;

        const existing = await db.providerBusiness.findFirst({
          where: { ownerUserId: user.userId },
          select: { id: true },
        });
        if (existing) throw new ConflictException({ code: 'BUSINESS_ALREADY_REGISTERED' });

        await this.assertServices(dto.serviceIds);
        const [created] = await db.$queryRaw<{ id: string }[]>`
          insert into provider_businesses
            (legal_name, pan, owner_user_id, base_point, service_radius_m, status)
          values
            (${dto.legalName}, ${dto.pan}, ${user.userId}::uuid,
             st_setsrid(st_makepoint(${dto.basePoint.lng}, ${dto.basePoint.lat}), 4326)::geography,
             ${dto.serviceRadiusM}, 'PENDING')
          returning id`;
        if (!created) throw new ConflictException({ code: 'BUSINESS_REGISTRATION_FAILED' });

        await db.businessService.createMany({
          data: dto.serviceIds.map((serviceId) => ({ businessId: created.id, serviceId })),
        });
        return created.id;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException({ code: 'PAN_ALREADY_EXISTS' });
      throw error;
    }

    return this.businessView(businessId);
  }

  async getBusiness(user: AuthUser): Promise<BusinessView> {
    const business = await this.ownedBusiness(user);
    return this.businessView(business.id);
  }

  async updateBusiness(
    user: AuthUser,
    dto: Partial<RegisterBusiness>,
  ): Promise<BusinessView> {
    let businessId: string;
    try {
      businessId = await this.txHost.run(async () => {
        const business = await this.ownedBusiness(user, true);
        const db = this.txHost.db;

        if (dto.serviceIds !== undefined) await this.assertServices(dto.serviceIds);
        if (
          dto.legalName !== undefined ||
          dto.pan !== undefined ||
          dto.serviceRadiusM !== undefined
        ) {
          await db.providerBusiness.update({
            where: { id: business.id },
            data: {
              ...(dto.legalName !== undefined ? { legalName: dto.legalName } : {}),
              ...(dto.pan !== undefined ? { pan: dto.pan } : {}),
              ...(dto.serviceRadiusM !== undefined
                ? { serviceRadiusM: dto.serviceRadiusM }
                : {}),
            },
          });
        }
        if (dto.basePoint !== undefined) {
          await db.$executeRaw`
            update provider_businesses
               set base_point = st_setsrid(
                 st_makepoint(${dto.basePoint.lng}, ${dto.basePoint.lat}), 4326
               )::geography
             where id = ${business.id}::uuid`;
        }
        if (dto.serviceIds !== undefined) {
          await db.businessService.deleteMany({ where: { businessId: business.id } });
          await db.businessService.createMany({
            data: dto.serviceIds.map((serviceId) => ({ businessId: business.id, serviceId })),
          });
        }
        return business.id;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException({ code: 'PAN_ALREADY_EXISTS' });
      throw error;
    }

    return this.businessView(businessId);
  }

  async listWorkers(user: AuthUser): Promise<WorkerView[]> {
    const business = await this.ownedBusiness(user);
    const rows = await this.workerRows(business.id);
    return rows.map(toWorkerView);
  }

  async getWorker(user: AuthUser, workerId: string): Promise<WorkerView> {
    const business = await this.ownedBusiness(user);
    return toWorkerView(await this.workerRow(business.id, workerId));
  }

  async createWorker(user: AuthUser, dto: UpsertWorker): Promise<WorkerView> {
    const workerId = await this.txHost.run(async () => {
      const business = await this.ownedBusiness(user, true);
      await this.assertWorkerPhoto(user.userId, dto.photoFileId);
      const data: Prisma.WorkerUncheckedCreateInput = {
        businessId: business.id,
        firstName: dto.firstName,
        lastInitial: dto.lastInitial,
        gender: dto.gender ?? null,
        photoFileId: dto.photoFileId ?? null,
        idNumberEnc: dto.idNumber
          ? Uint8Array.from(encryptBuffer(Buffer.from(dto.idNumber, 'utf8'), this.idEncryptionKey))
          : null,
        active: dto.active,
      };
      const worker = await this.txHost.db.worker.create({
        data,
        select: { id: true },
      });
      return worker.id;
    });
    return this.getWorker(user, workerId);
  }

  async updateWorker(
    user: AuthUser,
    workerId: string,
    dto: Partial<UpsertWorker>,
  ): Promise<WorkerView> {
    await this.txHost.run(async () => {
      const business = await this.ownedBusiness(user, true);
      await this.workerRow(business.id, workerId);
      await this.assertWorkerPhoto(user.userId, dto.photoFileId);
      const data: Prisma.WorkerUncheckedUpdateInput = {
        ...(dto.firstName !== undefined ? { firstName: dto.firstName } : {}),
        ...(dto.lastInitial !== undefined ? { lastInitial: dto.lastInitial } : {}),
        ...(dto.gender !== undefined ? { gender: dto.gender } : {}),
        ...(dto.photoFileId !== undefined ? { photoFileId: dto.photoFileId } : {}),
        ...(dto.idNumber !== undefined
          ? {
              idNumberEnc: Uint8Array.from(
                encryptBuffer(Buffer.from(dto.idNumber, 'utf8'), this.idEncryptionKey),
              ),
            }
          : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
      };
      await this.txHost.db.worker.update({
        where: { id: workerId },
        data,
      });
    });
    return this.getWorker(user, workerId);
  }

  async removeWorker(user: AuthUser, workerId: string): Promise<void> {
    await this.txHost.run(async () => {
      const business = await this.ownedBusiness(user, true);
      await this.workerRow(business.id, workerId);
      await this.txHost.db.worker.update({
        where: { id: workerId },
        data: { active: false },
      });
    });
  }

  async assignWorker(
    user: AuthUser,
    jobId: string,
    dto: AssignWorker,
  ): Promise<WorkerView> {
    try {
      await this.txHost.run(async () => {
        const job = await this.jobState.lock(jobId);
        this.assertJobBusiness(user, job);
        if (!['ASSIGNED', 'EN_ROUTE'].includes(job.status)) {
          throw new ConflictException({ code: 'JOB_NOT_REASSIGNABLE' });
        }
        if (job.assignedWorkerId === dto.workerId) {
          throw new ConflictException({ code: 'WORKER_ALREADY_ASSIGNED' });
        }

        const worker = await this.txHost.db.worker.findFirst({
          where: {
            id: dto.workerId,
            businessId: job.assignedBusinessId!,
            active: true,
          },
          select: { id: true, gender: true },
        });
        if (!worker) throw new NotFoundException({ code: 'WORKER_NOT_FOUND' });
        if (job.requiresFemaleWorker && worker.gender !== 'F') {
          throw new ConflictException({ code: 'FEMALE_WORKER_REQUIRED' });
        }
        if (worker.gender === 'F' && this.kathmanduHour(job.scheduledStart) >= 19) {
          throw new ConflictException({ code: 'LONE_FEMALE_AFTER_19_NOT_ALLOWED' });
        }

        await this.txHost.db.job.update({
          where: { id: jobId },
          data: { assignedWorkerId: worker.id },
        });
      });
    } catch (error) {
      if (isExclusionViolation(error)) {
        throw new ConflictException({ code: 'WORKER_SCHEDULE_CONFLICT' });
      }
      throw error;
    }
    return this.getWorker(user, dto.workerId);
  }

  checkIn(user: AuthUser, jobId: string, dto: CheckIn): Promise<CheckActionView> {
    return this.recordCheckAction(user, jobId, dto, 'CHECK_IN');
  }

  checkOut(user: AuthUser, jobId: string, dto: CheckIn): Promise<CheckActionView> {
    return this.recordCheckAction(user, jobId, dto, 'CHECK_OUT');
  }

  async complete(user: AuthUser, jobId: string, dto: CompleteJob): Promise<void> {
    await this.txHost.run(async () => {
      const job = await this.jobState.lock(jobId);
      this.assertJobBusiness(user, job);

      const [replay] = await this.txHost.db.$queryRaw<{ present: boolean }[]>`
        select true as present
          from job_events
         where job_id = ${jobId}::uuid and to_status = 'COMPLETED'
           and meta ->> 'clientId' = ${dto.clientId}
         limit 1`;
      if (replay && job.status === 'COMPLETED') return;

      const beforeIds = [...new Set(dto.beforePhotoIds)];
      const afterIds = [...new Set(dto.afterPhotoIds)];
      if (
        ['CLEANING', 'REPAIR'].includes(job.category.toUpperCase()) &&
        (beforeIds.length === 0 || afterIds.length === 0)
      ) {
        throw new PreconditionFailedException({ code: 'JOB_PHOTOS_REQUIRED' });
      }

      const files = await this.txHost.db.storedFile.findMany({
        where: { id: { in: [...beforeIds, ...afterIds] }, jobId },
        select: { id: true, kind: true },
      });
      const validBefore = new Set(
        files.filter((file) => file.kind === 'JOB_BEFORE').map((file) => file.id),
      );
      const validAfter = new Set(
        files.filter((file) => file.kind === 'JOB_AFTER').map((file) => file.id),
      );
      if (
        beforeIds.some((id) => !validBefore.has(id)) ||
        afterIds.some((id) => !validAfter.has(id))
      ) {
        throw new PreconditionFailedException({ code: 'JOB_PHOTOS_INVALID' });
      }

      await this.jobState.transition(jobId, 'COMPLETED', {
        actorType: 'PROVIDER',
        actorId: user.userId,
        meta: { clientId: dto.clientId, beforePhotoIds: beforeIds, afterPhotoIds: afterIds },
      });
    });
  }

  async workerCard(user: AuthUser, jobId: string): Promise<AssignedWorkerCard> {
    const [row] = await this.txHost.db.$queryRaw<{
      customer_id: string;
      assigned_business_id: string | null;
      first_name: string | null;
      last_initial: string | null;
      photo_url: string | null;
      business_name: string | null;
    }[]>`
      select j.customer_id, j.assigned_business_id,
             w.first_name, w.last_initial,
             case when w.photo_file_id is null then null
                  else '/files/' || w.photo_file_id end as photo_url,
             pb.legal_name as business_name
        from jobs j
        left join workers w on w.id = j.assigned_worker_id
        left join provider_businesses pb on pb.id = j.assigned_business_id
       where j.id = ${jobId}::uuid`;
    if (!row) throw new NotFoundException({ code: 'JOB_NOT_FOUND' });
    if (
      !can(user, 'job:read', {
        params: { id: jobId },
        ownerUserId: row.customer_id,
        ...(row.assigned_business_id
          ? { ownerBusinessId: row.assigned_business_id }
          : {}),
      })
    ) {
      throw new ForbiddenException();
    }
    if (!row.first_name || !row.last_initial || !row.business_name) {
      throw new NotFoundException({ code: 'WORKER_NOT_ASSIGNED' });
    }
    return {
      firstName: row.first_name,
      lastInitial: row.last_initial,
      photoUrl: row.photo_url,
      businessName: row.business_name,
      supportPhone: null,
    };
  }

  private async recordCheckAction(
    user: AuthUser,
    jobId: string,
    dto: CheckIn,
    type: CheckActionRow['type'],
  ): Promise<CheckActionView> {
    return this.txHost.run(async () => {
      const job = await this.jobState.lock(jobId);
      this.assertJobBusiness(user, job);

      const existing = await this.checkAction(dto.clientId);
      if (existing) return this.sameCheckAction(existing, jobId, type);
      if (type === 'CHECK_IN' && job.status !== 'ASSIGNED') {
        throw new ConflictException({ code: 'JOB_NOT_READY_FOR_CHECK_IN' });
      }
      if (type === 'CHECK_OUT' && job.status !== 'IN_PROGRESS') {
        throw new ConflictException({ code: 'JOB_NOT_READY_FOR_CHECK_OUT' });
      }

      const [inserted] = await this.txHost.db.$queryRaw<CheckActionRow[]>`
        insert into job_check_ins (job_id, client_id, type, occurred_at, point)
        values (
          ${jobId}::uuid, ${dto.clientId}::uuid, ${type}, ${new Date(dto.occurredAt)},
          st_setsrid(st_makepoint(${dto.point.lng}, ${dto.point.lat}), 4326)::geography
        )
        on conflict (client_id) do nothing
        returning id, job_id, client_id, type, occurred_at, server_received_at`;
      const action = inserted ?? (await this.checkAction(dto.clientId));
      if (!action) throw new ConflictException({ code: 'CHECK_ACTION_NOT_RECORDED' });
      if (!inserted) return this.sameCheckAction(action, jobId, type);

      if (type === 'CHECK_IN') {
        await this.jobState.transition(jobId, 'EN_ROUTE', {
          actorType: 'PROVIDER',
          actorId: user.userId,
          meta: { clientId: dto.clientId },
        });
        await this.jobState.transition(jobId, 'IN_PROGRESS', {
          actorType: 'PROVIDER',
          actorId: user.userId,
          meta: { clientId: dto.clientId },
        });
      }
      return toCheckActionView(action);
    });
  }

  private async checkAction(clientId: string): Promise<CheckActionRow | null> {
    const [row] = await this.txHost.db.$queryRaw<CheckActionRow[]>`
      select id, job_id, client_id, type, occurred_at, server_received_at
        from job_check_ins where client_id = ${clientId}::uuid`;
    return row ?? null;
  }

  private sameCheckAction(
    row: CheckActionRow,
    jobId: string,
    type: CheckActionRow['type'],
  ): CheckActionView {
    if (row.job_id !== jobId || row.type !== type) {
      throw new ConflictException({ code: 'CHECK_CLIENT_ID_REUSED' });
    }
    return toCheckActionView(row);
  }

  private async ownedBusiness(user: AuthUser, lock = false): Promise<BusinessOwnerRow> {
    if (!user.businessId) {
      throw new ForbiddenException({ code: 'PROVIDER_BUSINESS_REQUIRED' });
    }
    const [business] = lock
      ? await this.txHost.db.$queryRaw<BusinessOwnerRow[]>`
          select id, owner_user_id from provider_businesses
           where id = ${user.businessId}::uuid for update`
      : await this.txHost.db.$queryRaw<BusinessOwnerRow[]>`
          select id, owner_user_id from provider_businesses
           where id = ${user.businessId}::uuid`;
    if (!business) throw new NotFoundException({ code: 'BUSINESS_NOT_FOUND' });
    if (
      !can(user, 'business:manage', {
        params: {},
        ownerUserId: business.owner_user_id,
        ownerBusinessId: business.id,
      })
    ) {
      throw new ForbiddenException();
    }
    return business;
  }

  private assertJobBusiness(user: AuthUser, job: LockedJob): void {
    if (
      !job.assignedBusinessId ||
      !can(user, 'business:manage', {
        params: { id: job.id },
        ownerBusinessId: job.assignedBusinessId,
      })
    ) {
      throw new ForbiddenException();
    }
  }

  private async assertServices(serviceIds: string[]): Promise<void> {
    const services = await this.txHost.db.service.findMany({
      where: { id: { in: serviceIds }, active: true },
      select: { id: true },
    });
    if (services.length !== new Set(serviceIds).size || services.length !== serviceIds.length) {
      throw new BadRequestException({ code: 'INVALID_SERVICE_IDS' });
    }
  }

  private async assertWorkerPhoto(ownerUserId: string, photoFileId?: string): Promise<void> {
    if (!photoFileId) return;
    const file = await this.txHost.db.storedFile.findFirst({
      where: { id: photoFileId, kind: 'WORKER_PHOTO', ownerUserId },
      select: { id: true },
    });
    if (!file) throw new BadRequestException({ code: 'INVALID_WORKER_PHOTO' });
  }

  private async businessView(businessId: string): Promise<BusinessView> {
    const [row] = await this.txHost.db.$queryRaw<BusinessViewRow[]>`
      select pb.id, pb.legal_name, pb.status, pb.service_radius_m,
             pb.express_suspended_until, pb.created_at,
             coalesce(
               (select array_agg(bs.service_id order by bs.service_id)
                  from business_services bs where bs.business_id = pb.id),
               array[]::uuid[]
             ) as service_ids,
             case when q.rebook_rate is null then null
                  else round(q.rebook_rate * 100)::int end as would_rebook_pct,
             (select count(*)::int
                from jobs j
               where j.assigned_business_id = pb.id
                 and exists (select 1 from job_events e
                              where e.job_id = j.id and e.to_status = 'COMPLETED'))
               as jobs_completed
        from provider_businesses pb
        left join provider_quality_scores q on q.business_id = pb.id
       where pb.id = ${businessId}::uuid`;
    if (!row) throw new NotFoundException({ code: 'BUSINESS_NOT_FOUND' });
    return toBusinessView(row);
  }

  private workerRows(businessId: string, workerId?: string): Promise<WorkerRow[]> {
    return this.txHost.db.$queryRaw<WorkerRow[]>`
      select w.id, w.first_name, w.last_initial, w.gender,
             case when w.photo_file_id is null then null
                  else '/files/' || w.photo_file_id end as photo_url,
             w.active, (w.id_number_enc is not null) as id_on_file
        from workers w
       where w.business_id = ${businessId}::uuid
         and (${workerId ?? null}::uuid is null or w.id = ${workerId ?? null}::uuid)
       order by w.first_name, w.id`;
  }

  private async workerRow(businessId: string, workerId: string): Promise<WorkerRow> {
    const [row] = await this.workerRows(businessId, workerId);
    if (!row) throw new NotFoundException({ code: 'WORKER_NOT_FOUND' });
    return row;
  }

  private kathmanduHour(at: Date): number {
    return Number(
      new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Kathmandu',
        hour: '2-digit',
        hourCycle: 'h23',
      }).format(at),
    );
  }
}
