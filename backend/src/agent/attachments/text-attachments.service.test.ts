import type { Repository } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import type { AgentMessageEntity } from '../../database/entities';
import { TextAttachmentsService } from './text-attachments.service';
import type { StoredTextFileRow } from './text-files';

const row = (id: string, text = 'hello'): StoredTextFileRow => ({
  id,
  name: `${id}.md`,
  mediaType: 'text/markdown',
  kind: 'markdown',
  chars: text.length,
  lines: 1,
  outlined: false,
  text,
});

function service(result: unknown[]) {
  const query = vi.fn<(sql: string, params: unknown[]) => Promise<unknown[]>>(async () => result);
  const repo = { query } as unknown as Repository<AgentMessageEntity>;
  return { attachments: new TextAttachmentsService(repo), query };
}

describe('TextAttachmentsService (FA4.1)', () => {
  it('stores a message’s files as JSON on its row, and skips a message without files', async () => {
    const { attachments, query } = service([]);
    await attachments.save('m1', []);
    expect(query).not.toHaveBeenCalled();
    await attachments.save('m1', [row('f1')]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('SET "textFiles" = $1::jsonb'), [
      JSON.stringify([row('f1')]),
      'm1',
    ]);
  });

  it('returns a message’s files with their text and message id', async () => {
    const { attachments, query } = service([{ id: 'm1', textFiles: [row('f1'), row('f2')] }]);
    const files = await attachments.forMessage('m1');
    expect(files.map((file) => [file.messageId, file.id, file.kind, file.text])).toEqual([
      ['m1', 'f1', 'markdown', 'hello'],
      ['m1', 'f2', 'markdown', 'hello'],
    ]);
    expect(query.mock.calls[0]?.[0]).toContain(`"role" = 'user'`);
  });

  it('returns nothing for a message that is gone', async () => {
    expect(await service([]).attachments.forMessage('gone')).toEqual([]);
    expect(await service([]).attachments.findInSession('s1', 'f1')).toBeNull();
    expect(await service([]).attachments.findInMessage('s1', 'm1', 'f1')).toBeNull();
  });

  it('finds one file of a chat by id, scoped to the chat', async () => {
    const { attachments, query } = service([{ id: 'm4', textFiles: [row('f1', 'newest')] }]);
    const file = await attachments.findInSession('s1', 'f1');
    expect(file).toMatchObject({ messageId: 'm4', id: 'f1', text: 'newest' });
    expect(query.mock.calls[0]?.[1]).toEqual(['s1', 'f1']);
    expect(query.mock.calls[0]?.[0]).toContain('ORDER BY m."createdAt" DESC');
  });

  it('finds one file of one message for the viewer', async () => {
    const { attachments, query } = service([{ id: 'm1', textFiles: [row('f2')] }]);
    expect(await attachments.findInMessage('s1', 'm1', 'f2')).toMatchObject({ id: 'f2' });
    expect(query.mock.calls[0]?.[1]).toEqual(['s1', 'm1', 'f2']);
  });

  it('lists a chat’s files without their text, oldest first', async () => {
    const { attachments } = service([
      { id: 'm1', textFiles: [{ ...row('f1'), text: undefined }] },
      { id: 'm3', textFiles: [{ ...row('f2'), text: undefined }] },
    ]);
    expect(await attachments.listForSession('s1')).toEqual([
      {
        messageId: 'm1',
        files: [
          {
            id: 'f1',
            name: 'f1.md',
            mediaType: 'text/markdown',
            chars: 5,
            lines: 1,
            outlined: false,
          },
        ],
      },
      {
        messageId: 'm3',
        files: [
          {
            id: 'f2',
            name: 'f2.md',
            mediaType: 'text/markdown',
            chars: 5,
            lines: 1,
            outlined: false,
          },
        ],
      },
    ]);
  });

  it('collects the ids a chat already uses', async () => {
    const { attachments } = service([{ id: 'f1' }, { id: 'f2' }]);
    expect(await attachments.idsInSession('s1')).toEqual(new Set(['f1', 'f2']));
  });
});
