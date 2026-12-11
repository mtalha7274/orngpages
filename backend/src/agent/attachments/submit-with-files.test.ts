import type { AgentUIMessage } from '@repo/shared/agent';
import { BadRequestException, HttpException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectEntity, AgentSessionEntity } from '../../database/entities';
import { AgentController } from '../agent.controller';
import { RunService } from '../runs/run.service';
import type { StoredTextFile } from './text-attachments.service';
import { ownerGrant } from '../../auth/owner-only-access';

const project = { id: 'p1', userId: 'u1' } as ProjectEntity;
const grant = ownerGrant(project);
const session = { id: 's1', projectId: 'p1' } as AgentSessionEntity;

const noop = async () => undefined;

function harness({ takenIds = [] as string[], quotaFull = false } = {}) {
  const saved: AgentUIMessage[] = [];
  const stored: { messageId: string; files: unknown[] }[] = [];
  const charged: number[] = [];
  const runs = {
    findOne: async () => null,
    count: async () => 0,
    create: (value: Record<string, unknown>) => value,
    save: async (value: Record<string, unknown>) => ({ ...value, queuedAt: new Date() }),
  };
  const service = new RunService(
    runs as never,
    { add: async () => ({}) } as never,
    {
      find: async () => null,
      save: async ({ message }: { message: AgentUIMessage }) => {
        saved.push(structuredClone(message));
      },
      markOptionAnswered: noop,
      patchMetadata: noop,
    } as never,
    { touch: noop } as never,
    { append: noop } as never,
    { push: noop } as never,
    {} as never,
    { publish: noop } as never,
    {
      save: async (messageId: string, files: unknown[]) => {
        if (files.length > 0) stored.push({ messageId, files });
      },
      idsInSession: async () => new Set(takenIds),
    } as never,
    {
      charge: async (_projectId: string, chars: number) => {
        if (quotaFull) throw new HttpException({ code: 'TEXT_FILES_DAILY_LIMIT' }, 429);
        charged.push(chars);
      },
    } as never,
    // MCP-FIRST-PLAN MF1: the AI chat is on.
    { assertEnabled: async () => undefined } as never,
  );
  return { service, saved, stored, charged };
}

const request = (textFiles: { id: string; name: string; text: string }[], text = '') => ({
  message: {
    id: 'm1',
    text,
    textFiles: textFiles.map((file) => ({ ...file, mediaType: 'text/plain' })),
  },
  idempotencyKey: 'k1',
  clientTimezone: 'UTC',
});

describe('submitting a message with text files (FA3, FA4.1)', () => {
  it('takes a message that is only files, keeps the text beside it and only the list in its metadata', async () => {
    const { service, saved, stored, charged } = harness();
    const response = await service.submit(
      project,
      session,
      request([{ id: 'f1', name: 'menu.md', text: '# Menu\r\nTacos  \r\n' }]),
    );
    expect(response.disposition).toBe('started');
    expect(saved[0]?.metadata?.textFiles).toEqual([
      {
        id: 'f1',
        name: 'menu.md',
        mediaType: 'text/markdown',
        chars: 13,
        lines: 3,
        outlined: false,
      },
    ]);
    expect(JSON.stringify(saved[0])).not.toContain('Tacos');
    expect(stored).toEqual([
      {
        messageId: 'm1',
        files: [expect.objectContaining({ id: 'f1', kind: 'markdown', text: '# Menu\nTacos\n' })],
      },
    ]);
    expect(charged).toEqual([13]);
  });

  it('gives a reused id the next free one in the chat', async () => {
    const { service, saved, stored } = harness({ takenIds: ['f1'] });
    await service.submit(
      project,
      session,
      request([{ id: 'f1', name: 'prices.csv', text: 'a,b' }], 'here'),
    );
    expect(saved[0]?.metadata?.textFiles?.[0]?.id).toBe('f2');
    expect(stored[0]?.files[0]).toMatchObject({ id: 'f2' });
  });

  it('refuses a file that is not text, before anything is stored', async () => {
    const { service, saved } = harness();
    await expect(
      service.submit(
        project,
        session,
        request([{ id: 'f1', name: 'logo.png', text: 'x' }]) as never,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(saved).toEqual([]);
  });

  it('stops at the daily cap, before anything is stored', async () => {
    const { service, saved } = harness({ quotaFull: true });
    await expect(
      service.submit(project, session, request([{ id: 'f1', name: 'a.txt', text: 'x' }]) as never),
    ).rejects.toBeInstanceOf(HttpException);
    expect(saved).toEqual([]);
  });
});

describe('GET …/messages/:messageId/files/:fileId (FA4.3)', () => {
  const file: StoredTextFile = {
    messageId: 'm1',
    id: 'f1',
    name: 'menu.md',
    mediaType: 'text/markdown',
    kind: 'markdown',
    chars: 6,
    lines: 1,
    outlined: false,
    text: '# Menu',
  };

  function controller(found: StoredTextFile | null) {
    const findInMessage = vi.fn<(...args: string[]) => Promise<StoredTextFile | null>>(
      async () => found,
    );
    const sessions = {
      require: vi.fn<(...args: string[]) => Promise<AgentSessionEntity>>(async () => session),
    };
    const instance = new AgentController(
      sessions as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { findInMessage } as never,
      // MCP-SERVER-PLAN 6.3: the outside-app lease (not used by these routes).
      {} as never,
    );
    return { instance, findInMessage, sessions };
  }

  it('returns the file with its text, checked against the project’s chat', async () => {
    const { instance, findInMessage, sessions } = controller(file);
    expect(await instance.textFile(project, grant, 's1', 'm1', 'f1')).toEqual({
      id: 'f1',
      name: 'menu.md',
      mediaType: 'text/markdown',
      chars: 6,
      lines: 1,
      outlined: false,
      text: '# Menu',
    });
    expect(sessions.require).toHaveBeenCalledWith('p1', 's1', grant);
    expect(findInMessage).toHaveBeenCalledWith('s1', 'm1', 'f1');
  });

  it('is a 404 when the file is not there', async () => {
    await expect(
      controller(null).instance.textFile(project, grant, 's1', 'm1', 'f9'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
