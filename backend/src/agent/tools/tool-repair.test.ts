import { InvalidToolInputError, NoSuchToolError } from 'ai';
import { describe, expect, it } from 'vitest';
import { LANES } from '../runner/lanes';
import { isRecoverableToolError, repairToolCall } from './tool-repair';

const call = (toolName: string) => ({
  type: 'tool-call' as const,
  toolCallId: 'call_1',
  toolName,
  input: '{"files":[]}',
});
const missing = (toolName: string) => new NoSuchToolError({ toolName, availableTools: [] });

describe('repairToolCall (CHAT-RELIABILITY-PLAN R3.2)', () => {
  it('turns an editing tool the chat lane lacks into the hand-off to the build lane', () => {
    const repaired = repairToolCall(call('write_files'), missing('write_files'), LANES.quick.tools);
    expect(repaired?.toolName).toBe('switch_to_build');
    expect(JSON.parse(repaired!.input)).toEqual({ why: expect.stringContaining('write_files') });
  });

  it('corrects a misspelled name the lane does have', () => {
    expect(
      repairToolCall(
        call('functions.edit_files'),
        missing('functions.edit_files'),
        LANES.quick.tools,
      )?.toolName,
    ).toBe('edit_files');
    expect(
      repairToolCall(call('EditFiles'), missing('EditFiles'), LANES.quick.tools)?.toolName,
    ).toBe('edit_files');
  });

  it('turns a one-edit edit_file call into edit_files (AGENT-QUALITY-PLAN AQ1.6)', () => {
    const repaired = repairToolCall(
      {
        ...call('edit_file'),
        input: JSON.stringify({
          path: 'src/sections/Hero.tsx',
          oldText: 'Old headline',
          newText: 'New headline',
          summary: 'Changed the headline',
        }),
      },
      missing('edit_file'),
      LANES.quick.tools,
    );
    expect(repaired?.toolName).toBe('edit_files');
    expect(JSON.parse(repaired!.input)).toEqual({
      edits: [{ path: 'src/sections/Hero.tsx', oldText: 'Old headline', newText: 'New headline' }],
      summary: 'Changed the headline',
    });
  });

  it('leaves anything else to the model as an error result', () => {
    expect(
      repairToolCall(call('make_coffee'), missing('make_coffee'), LANES.quick.tools),
    ).toBeNull();
    // The build lane has no hand-off to switch to.
    expect(
      repairToolCall(call('publish_site'), missing('publish_site'), LANES.build.tools),
    ).toBeNull();
  });

  it('treats wrong tool calls as recoverable, not as run failures', () => {
    expect(isRecoverableToolError(missing('x'))).toBe(true);
    expect(
      isRecoverableToolError(
        new InvalidToolInputError({ toolName: 'x', toolInput: '{', cause: 'bad' }),
      ),
    ).toBe(true);
    expect(isRecoverableToolError(new Error('provider down'))).toBe(false);
    // What the UI stream's onError gets for an invalid call (AI SDK v7).
    expect(isRecoverableToolError(missing('verify_project').toString())).toBe(true);
    expect(isRecoverableToolError('Error: provider down')).toBe(false);
  });
});
