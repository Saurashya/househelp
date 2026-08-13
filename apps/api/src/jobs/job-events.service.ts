import { Injectable } from '@nestjs/common';
import { Subject, filter, type Observable } from 'rxjs';
import type { JobStatus } from '@househelp/contracts';

export interface JobStatusChange {
  jobId: string;
  status: JobStatus;
  at: Date;
}

/**
 * §17. An in-process RxJS Subject, which works **only because there is exactly one
 * API instance**. The day a second one starts, a customer connected to instance A
 * stops seeing transitions written by instance B, silently — the fix is Postgres
 * LISTEN/NOTIFY fan-out. This is in the runbook; it is a Phase 2 trap, not a Phase
 * 1 problem.
 */
@Injectable()
export class JobEventsService {
  private readonly changes = new Subject<JobStatusChange>();

  publish(change: JobStatusChange): void {
    this.changes.next(change);
  }

  forJob(jobId: string): Observable<JobStatusChange> {
    return this.changes.pipe(filter((c) => c.jobId === jobId));
  }
}
