/**
 * The only external dependency in Phase 1 (§3). Dev and staging use the fake;
 * every send in every environment lands in `sms_outbox` first (§19) so retries,
 * per-user caps and the daily ceiling are enforced in one place.
 */
export type TemplateKey =
  | 'OTP'
  | 'OFFER_RECEIVED'
  | 'SLOT_UNAVAILABLE'
  | 'JOB_ASSIGNED'
  | 'JOB_COMPLETED'
  | 'TOPUP_APPROVED'
  | 'TOPUP_REJECTED';

export interface Notifier {
  sms(toE164: string, template: TemplateKey, vars: Record<string, string>): Promise<void>;
}

export interface SentSms {
  readonly to: string;
  readonly template: TemplateKey;
  readonly vars: Record<string, string>;
}

/** Test double and dev default — collects instead of sending. */
export class CollectingNotifier implements Notifier {
  readonly sent: SentSms[] = [];

  async sms(to: string, template: TemplateKey, vars: Record<string, string>): Promise<void> {
    this.sent.push({ to, template, vars });
  }

  clear(): void {
    this.sent.length = 0;
  }
}

export interface SparrowConfig {
  readonly token: string;
  readonly from: string;
  readonly endpoint?: string;
}

/**
 * Renders happen upstream in the outbox; this only pushes an already-rendered body.
 * Keep messages under 160 GSM-7 characters — Devanagari forces UCS-2 at 70 chars
 * per segment (§19).
 */
export class SparrowSms {
  constructor(private readonly cfg: SparrowConfig) {
    if (!cfg.token) throw new Error('Sparrow SMS is not configured (SPARROW_TOKEN missing)');
  }

  async send(toE164: string, body: string): Promise<void> {
    const endpoint = this.cfg.endpoint ?? 'https://api.sparrowsms.com/v2/sms/';
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token: this.cfg.token,
        from: this.cfg.from,
        // Sparrow expects a local 98XXXXXXXX, not E.164.
        to: toE164.replace(/^\+977/, ''),
        text: body,
      }),
    });
    if (!res.ok) throw new Error(`Sparrow SMS failed: ${res.status} ${await res.text()}`);
  }
}
