import { Injectable, Logger } from '@nestjs/common';

/** What a listener hears after a code version is saved. */
export interface CodeSavedEvent {
  projectId: string;
  ownerId: string;
  versionId: string;
  source: string;
}

type Listener = (event: CodeSavedEvent) => Promise<void> | void;

/**
 * CODE-EXPORT-PLAN CE5.6: one place to hear that a project's code changed (agent, owner, undo, template, migration),
 * so features like GitHub sync plug in without touching the code store. Listeners run after the save is committed;
 * a failing listener is logged and never fails the save.
 */
@Injectable()
export class CodeSavedHooks {
  private readonly logger = new Logger(CodeSavedHooks.name);
  private readonly listeners: Listener[] = [];

  register(listener: Listener): void {
    this.listeners.push(listener);
  }

  async emit(event: CodeSavedEvent): Promise<void> {
    for (const listener of this.listeners) {
      try {
        // eslint-disable-next-line no-await-in-loop -- few listeners, each quick (they queue work)
        await listener(event);
      } catch (error) {
        this.logger.warn(
          `code.saved listener failed projectId=${event.projectId}: ${String(error)}`,
        );
      }
    }
  }
}
