import { Injectable } from '@nestjs/common';
import type { AgentMessageMetadata, AgentUIMessage } from '@repo/shared/agent';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  AgentRunEntity,
  AgentSessionEntity,
  CodeVersionEntity,
  ProjectEntity,
  type RunStatus,
} from '../../../database/entities';
import { describeCodeChange } from '../../../code/describe-code-change';
import { MessageStore } from '../../messages/message-store';
import { sanitizeAssistantText } from '../response-hygiene';

/** PRODUCT-REVIEW §2.1: The settle stage: the reply saved as the owner sees it, and a change's before and after. */
@Injectable()
export class RunSettling {
  constructor(
    @InjectRepository(CodeVersionEntity)
    private readonly codeVersions: Repository<CodeVersionEntity>,
    private readonly messages: MessageStore,
  ) {}

  /** Stores the reply as the client sees it, minus transient parts, with internal ids scrubbed from text. */
  async persist(
    run: AgentRunEntity,
    session: AgentSessionEntity,
    message: AgentUIMessage,
    status: AgentMessageMetadata['status'],
  ): Promise<void> {
    const parts: AgentUIMessage['parts'] = [];
    for (const part of message.parts) {
      if (part.type === 'data-editing-section' || part.type === 'data-queue') {
        continue;
      }
      parts.push(
        part.type === 'text' && status !== 'streaming'
          ? { type: 'text', text: sanitizeAssistantText(part.text), state: 'done' }
          : part,
      );
    }
    const hasContent = parts.some((part) => part.type !== 'step-start');
    if (!hasContent && status === 'streaming') {
      return;
    }
    await this.messages.save({
      message: {
        ...message,
        id: run.id,
        parts,
        metadata: { ...message.metadata!, runId: run.id, status },
      },
      sessionId: session.id,
      projectId: run.projectId,
      runId: run.id,
    });
  }

  statusFor(status: RunStatus): AgentMessageMetadata['status'] {
    if (status === 'ABORTED') {
      return 'stopped';
    }
    return status === 'FAILED' ? 'failed' : 'complete';
  }

  withText(message: AgentUIMessage, text: string, always = false): AgentUIMessage {
    const hasText = message.parts.some((part) => part.type === 'text' && part.text.trim());
    return hasText && !always
      ? message
      : { ...message, parts: [...message.parts, { type: 'text', text, state: 'done' }] };
  }

  /** The step's before/after for a change. */
  async afterMutation(
    project: ProjectEntity,
    changeSetId: string,
  ): Promise<{ before: string | null; after: string | null }> {
    // Code sites: `changeSetId` is a code version id (CODE-SITE-PLAN C5).
    const version = await this.codeVersions.findOne({ where: { id: changeSetId } });
    if (version) {
      return describeCodeChange(version.files);
    }
    return { before: null, after: null };
  }
}
