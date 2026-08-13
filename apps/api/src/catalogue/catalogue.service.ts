import { Injectable, NotFoundException } from '@nestjs/common';
import { TransactionHost } from '@househelp/db';
import { resolvePrice, type PriceRule } from '@househelp/core';
import type { PriceSnapshot, ServiceView } from '@househelp/contracts';

interface ServiceRow {
  id: string;
  category: string;
  name: string;
  base_price_paisa: bigint;
  duration_min: number;
  lane: 'EXPRESS' | 'QUOTE' | 'BOTH';
}

interface PriceRuleRow {
  id: string;
  service_id: string | null;
  label: string;
  multiplier: string;
  active_from: Date;
  active_to: Date | null;
  dow_mask: number;
  hour_start: number;
  hour_end: number;
  priority: number;
}

@Injectable()
export class CatalogueService {
  constructor(private readonly txHost: TransactionHost) {}

  async listServices(): Promise<ServiceView[]> {
    const rows = await this.txHost.db.$queryRaw<ServiceRow[]>`
      select id, category, name, base_price_paisa, duration_min, lane
        from services where active = true order by category, name`;

    return rows.map((s) => ({
      id: s.id,
      category: s.category,
      name: s.name,
      basePricePaisa: s.base_price_paisa.toString(),
      durationMin: s.duration_min,
      lane: s.lane,
    }));
  }

  /**
   * The quote a customer sees before confirming. `jobs.price_snapshot` is written
   * from this and never recomputed — if ops edits a rule tomorrow, yesterday's jobs
   * and their credit bands must not move (§11.1).
   */
  async quote(serviceId: string, at: Date): Promise<PriceSnapshot> {
    const db = this.txHost.db;

    const [service] = await db.$queryRaw<ServiceRow[]>`
      select id, category, name, base_price_paisa, duration_min, lane
        from services where id = ${serviceId}::uuid and active = true`;
    if (!service) throw new NotFoundException({ code: 'SERVICE_NOT_FOUND' });

    // tstzrange has no Prisma scalar (§6.1) — unpack the bounds here and let the
    // pure resolver in packages/core do the deciding.
    const ruleRows = await db.$queryRaw<PriceRuleRow[]>`
      select id, service_id, label, multiplier::text as multiplier,
             lower(active_range) as active_from, upper(active_range) as active_to,
             dow_mask, hour_start, hour_end, priority
        from price_rules
       where active_range @> ${at}::timestamptz
         and (service_id is null or service_id = ${serviceId}::uuid)`;

    const rules: PriceRule[] = ruleRows.map((r) => ({
      id: r.id,
      serviceId: r.service_id,
      label: r.label,
      multiplier: r.multiplier,
      activeFrom: r.active_from,
      activeTo: r.active_to,
      dowMask: r.dow_mask,
      hourStart: r.hour_start,
      hourEnd: r.hour_end,
      priority: r.priority,
    }));

    const snapshot = resolvePrice(
      { id: service.id, basePricePaisa: service.base_price_paisa },
      at,
      rules,
    );

    return {
      base: snapshot.base.toString(),
      multiplier: snapshot.multiplier,
      ruleLabel: snapshot.ruleLabel,
      total: snapshot.total.toString(),
    };
  }

  /** Duration comes from the catalogue, so the slot is derived, never client-supplied. */
  async slotFor(serviceId: string, start: Date): Promise<{ start: Date; end: Date }> {
    const [service] = await this.txHost.db.$queryRaw<{ duration_min: number }[]>`
      select duration_min from services where id = ${serviceId}::uuid and active = true`;
    if (!service) throw new NotFoundException({ code: 'SERVICE_NOT_FOUND' });

    return { start, end: new Date(start.getTime() + service.duration_min * 60_000) };
  }
}
