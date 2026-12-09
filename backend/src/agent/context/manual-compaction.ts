import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AgentSessionEntity } from '../../database/entities';
import { MessageStore } from '../messages/message-store';
import { CompactionService } from './compaction.service';
import { selectHistory } from './context-builder';

/** Compacts a chat outside any run: `POST /sessions/:id/compact` (ops/tests, `MANUAL`), and between turns once
 * a chat has more than a few turns (`AUTO`, AI-COST-PLAN Q2: history stays short without mid-turn trimming). */
@Injectable()
export class ManualCompaction {
  constructor(
    @InjectRepository(AgentSessionEntity) private readonly sessions: Repository<AgentSessionEntity>,
    private readonly messages: MessageStore,
    private readonly compaction: CompactionService,
  ) {}

  async compact(sessionId: string, trigger: 'MANUAL' | 'AUTO' = 'MANUAL'): Promise<void> {
    const session = await this.sessions.findOne({ where: { id: sessionId } });
    if (!session) {
      return;
    }
    const summary = await this.compaction.activeSummary(session);
    const history = selectHistory(
      await this.messages.listForSession(session.id),
      null,
      summary?.throughCreatedAt ?? null,
    );
    await this.compaction.compact({
      session,
      messages: history,
      trigger,
      // Asked for explicitly: summarize everything but the newest few runs, however small the chat is.
      budget: 0,
      runId: null,
    });
  }
}
