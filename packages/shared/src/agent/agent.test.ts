import { describe, expect, it } from 'vitest';
import {
  ChatCardSchema,
  AgentMessageMetadataSchema,
  SubmitMessageRequestSchema,
  agentDataPartSchemas,
} from './index';

describe('ChatCardSchema', () => {
  it('discriminates on kind', () => {
    expect(ChatCardSchema.safeParse({ kind: 'stock_photos', photos: [] }).success).toBe(true);
    expect(ChatCardSchema.safeParse({ kind: 'made-up' }).success).toBe(false);
  });
});

describe('agent contracts (AGENT-PLAN A1)', () => {
  it('defaults message metadata for a bare message', () => {
    const metadata = AgentMessageMetadataSchema.parse({ createdAt: new Date().toISOString() });
    expect(metadata).toMatchObject({
      runId: null,
      status: 'complete',
      sectionRefs: [],
      optionId: null,
    });
  });

  it('validates every custom data part the harness streams', () => {
    expect(
      agentDataPartSchemas.step.safeParse({
        toolCallId: 'c1',
        label: 'Updating your headline…',
        status: 'done',
        summary: 'Changed the headline',
        changeSetId: 'cs1',
        before: null,
        after: null,
      }).success,
    ).toBe(true);
    expect(
      agentDataPartSchemas.plan.safeParse({
        items: [{ id: 'a', title: 'Warmer colors', status: 'in_progress' }],
      }).success,
    ).toBe(true);
    expect(
      agentDataPartSchemas.approval.safeParse({
        toolCallId: 'c2',
        kind: 'publish',
        title: 'Ready?',
        body: null,
        confirmLabel: 'Publish',
        cancelLabel: 'Not yet',
      }).success,
    ).toBe(true);
  });

  it('fills submit defaults so a minimal message is valid', () => {
    const parsed = SubmitMessageRequestSchema.parse({
      message: { id: 'm1', text: 'Make it pop' },
      idempotencyKey: 'k1',
      clientTimezone: 'UTC',
    });
    expect(parsed.message).toMatchObject({
      sectionRefs: [],
      attachmentAssetIds: [],
      files: [],
      optionId: null,
    });
  });
});
