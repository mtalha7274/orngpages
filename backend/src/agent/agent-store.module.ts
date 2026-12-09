import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  AgentCompactionEntity,
  AgentMessageEntity,
  AgentRunEntity,
  AgentSessionEntity,
  ChangeSetEntity,
  CodeVersionEntity,
} from '../database/entities';
import { QUEUE_NAMES } from '../queue/queue-names';
import { TextAttachmentsService } from './attachments/text-attachments.service';
import { TextFileQuota } from './attachments/text-file-quota';
import { MessageStore } from './messages/message-store';
import { RunAbortService } from './runs/run-abort.service';
import { RunService } from './runs/run.service';
import { SteerInbox } from './runs/steer-inbox';
import { SessionService } from './sessions/session.service';
import { RunEventLog } from './stream/run-event-log';

/** The parts of the agent harness both processes share (AGENT-PLAN §3): chats, messages, the run queue, the
 * run event log, steering and abort. No AI, no tools. Also what other modules import to post a message into
 * a chat (the welcome after a design is applied). */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      AgentSessionEntity,
      AgentMessageEntity,
      AgentRunEntity,
      AgentCompactionEntity,
      ChangeSetEntity,
      CodeVersionEntity,
    ]),
    BullModule.registerQueue({ name: QUEUE_NAMES.agent }),
  ],
  providers: [
    MessageStore,
    SessionService,
    RunEventLog,
    SteerInbox,
    RunAbortService,
    RunService,
    // CHAT-ATTACHMENTS-PLAN FA4: files attached to chat messages (the api's viewer, the worker's context).
    TextAttachmentsService,
    TextFileQuota,
  ],
  exports: [
    TypeOrmModule,
    MessageStore,
    SessionService,
    RunEventLog,
    SteerInbox,
    RunAbortService,
    RunService,
    TextAttachmentsService,
  ],
})
export class AgentStoreModule {}
