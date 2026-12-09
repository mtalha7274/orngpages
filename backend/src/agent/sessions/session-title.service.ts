import { Injectable } from '@nestjs/common';
import { generateText } from 'ai';
import { AiBudgetService } from '../../ai/ai-budget.service';
import { AiUsageService } from '../../ai/ai-usage.service';
import { ModelFactory } from '../../ai/model.factory';
import { usageFromStep } from '../../ai/usage-from-step';
import type { AgentSessionEntity } from '../../database/entities';
import { MessageStore } from '../messages/message-store';
import { renderTranscript } from '../context/transcript';
import { NEW_CHAT_TITLE, SessionService } from './session.service';
import { answerTokens } from '../../ai/model-catalog';

const MAX_TITLE_CHARS = 40;

/** A7.3: after a chat's first completed run, a short utility-model title ("Summer colors", "Sarah's quote"). */
@Injectable()
export class SessionTitleService {
  constructor(
    private readonly models: ModelFactory,
    private readonly messages: MessageStore,
    private readonly sessions: SessionService,
    private readonly usage: AiUsageService,
    private readonly budget: AiBudgetService,
  ) {}

  async maybeTitle(session: AgentSessionEntity, runId: string): Promise<void> {
    if (session.titleSource !== 'AUTO' || session.title !== NEW_CHAT_TITLE) {
      return;
    }
    const history = await this.messages.listForSession(session.id);
    const transcript = renderTranscript(history.slice(0, 4));
    if (!transcript.trim()) {
      return;
    }
    const resolved = this.models.create('utility');
    const result = await generateText({
      model: resolved.model,
      instructions:
        'Name this chat in 2 to 4 words, in the same language the owner writes in, like a short label they\'d recognize later (e.g. "Summer colors", "New lead from Sarah"). Reply with the title only: no quotes, no punctuation at the end.',
      prompt: transcript,
      maxOutputTokens: answerTokens(resolved.modelId, 20),
      providerOptions: resolved.providerOptions,
      maxRetries: resolved.maxRetries,
    });
    const usage = usageFromStep(result, resolved.modelId);
    await Promise.all([
      this.usage.record({
        userId: session.userId,
        projectId: session.projectId,
        runId,
        purpose: 'utility',
        model: resolved.modelId,
        usage,
      }),
      usage.costUsd > 0 ? this.budget.addSpend(session.userId, usage.costUsd) : Promise.resolve(),
    ]);
    const title = result.text
      .trim()
      .replaceAll(/^["'“”]+|["'“”.]+$/g, '')
      .slice(0, MAX_TITLE_CHARS)
      .trim();
    if (title) {
      await this.sessions.setAutoTitle(session, title);
    }
  }
}
