import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { AdminActionEntity } from '../database/entities';

export interface AdminAuditEntry {
  action: string;
  targetType:
    | 'user'
    | 'project'
    | 'subscription'
    | 'session'
    | 'admin'
    | 'template'
    | 'partner_key'
    | 'abuse_report'
    | 'platform'
    /** An edition's chatbot (hosted). */
    | 'bot';
  targetId?: string | null;
  reason?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
}

/** ADMIN-PLAN A1.3: writes the append-only `admin_actions` log. Every admin write goes through here. */
@Injectable()
export class AdminAuditService {
  constructor(
    @InjectRepository(AdminActionEntity) private readonly actions: Repository<AdminActionEntity>,
  ) {}

  /** Returns the row id (an impersonation session is keyed by the row that started it). */
  async record(entry: AdminAuditEntry): Promise<string> {
    const row = await this.actions.save(
      this.actions.create({
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId ?? null,
        // Optional (2026-12-07): an empty reason is no reason.
        reason: entry.reason?.trim() || null,
        before: entry.before ?? null,
        after: entry.after ?? null,
        ip: entry.ip ?? null,
      }),
    );
    return row.id;
  }

  find(id: string): Promise<AdminActionEntity | null> {
    return this.actions.findOne({ where: { id } });
  }
}
