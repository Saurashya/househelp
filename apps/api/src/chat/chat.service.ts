import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { TransactionHost } from '@househelp/db';
import { redact } from '@househelp/core';
import type { ChatMessageView, SendChatMessage } from '@househelp/contracts';
import { can } from '../auth/policy/can';
import type { AuthUser } from '../auth/jwt.strategy';

interface MessageRow {
  id: bigint;
  job_id: string;
  sender_user_id: string;
  body_display: string;
  flags: string[];
  created_at: Date;
}

interface JobPartiesRow {
  customer_id: string;
  assigned_business_id: string | null;
}

/**
 * §14.4. `body_raw` is stored as ops evidence and is deliberately absent from every
 * view in this file — a mapper that carries it is the redaction failing silently.
 */
const toView = (r: MessageRow, viewerUserId: string): ChatMessageView => ({
  id: r.id.toString(),
  jobId: r.job_id,
  senderUserId: r.sender_user_id,
  mine: r.sender_user_id === viewerUserId,
  body: r.body_display,
  flagged: r.flags.length > 0,
  createdAt: r.created_at.toISOString(),
});

@Injectable()
export class ChatService {
  constructor(private readonly txHost: TransactionHost) {}

  async send(jobId: string, user: AuthUser, dto: SendChatMessage): Promise<ChatMessageView> {
    await this.assertParty(jobId, user);
    const { display, flags } = redact(dto.body);

    const [row] = await this.txHost.db.$queryRaw<MessageRow[]>`
      insert into chat_messages (job_id, sender_user_id, body_raw, body_display, flags)
      values (${jobId}::uuid, ${user.userId}::uuid, ${dto.body}, ${display}, ${flags})
      returning id, job_id, sender_user_id, body_display, flags, created_at`;
    if (!row) throw new NotFoundException({ code: 'JOB_NOT_FOUND' });

    return toView(row, user.userId);
  }

  async list(jobId: string, user: AuthUser): Promise<ChatMessageView[]> {
    await this.assertParty(jobId, user);

    const rows = await this.txHost.db.$queryRaw<MessageRow[]>`
      select id, job_id, sender_user_id, body_display, flags, created_at
        from chat_messages
       where job_id = ${jobId}::uuid
       order by id
       limit 500`;
    return rows.map((r) => toView(r, user.userId));
  }

  /**
   * Chat is the two parties only. Ops is excluded on purpose — they read the raw
   * bodies through the dispute workspace, where the access is logged.
   */
  private async assertParty(jobId: string, user: AuthUser): Promise<void> {
    const [job] = await this.txHost.db.$queryRaw<JobPartiesRow[]>`
      select customer_id, assigned_business_id from jobs where id = ${jobId}::uuid`;
    if (!job) throw new NotFoundException({ code: 'JOB_NOT_FOUND' });

    const allowed = can(user, 'job:chat', {
      params: { id: jobId },
      ownerUserId: job.customer_id,
      ...(job.assigned_business_id ? { ownerBusinessId: job.assigned_business_id } : {}),
    });
    if (!allowed) throw new ForbiddenException();
  }
}
