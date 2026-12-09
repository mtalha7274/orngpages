import type { LanguageModelV4ToolCall } from '@ai-sdk/provider';
import { InvalidToolInputError, NoSuchToolError } from 'ai';
import { LANES, SWITCH_TOOL } from '../runner/lanes';

const BUILD_TOOLS = new Set(LANES.build.tools);

/** `functions.write_files`, `WriteFiles`, `write-files` → `write_files`. */
function normalizeToolName(name: string): string {
  return name
    .replace(/^.*[.:/]/, '')
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replaceAll('-', '_')
    .toLowerCase();
}

/** AGENT-QUALITY-PLAN AQ1.6: a one-edit `edit_file` call (no lane has it, but older prompts and models name it) as the
 * `edit_files` call every editing lane has. Null when the input isn't a whole edit. */
function asEditFiles(toolCall: LanguageModelV4ToolCall): LanguageModelV4ToolCall | null {
  try {
    const input = JSON.parse(toolCall.input) as Record<string, unknown>;
    const { path, oldText, newText, replaceAll, summary, reason } = input;
    if (typeof path !== 'string' || typeof oldText !== 'string' || typeof newText !== 'string') {
      return null;
    }
    return {
      ...toolCall,
      toolName: 'edit_files',
      input: JSON.stringify({
        edits: [{ path, oldText, newText, ...(replaceAll === undefined ? {} : { replaceAll }) }],
        summary: typeof summary === 'string' && summary.trim() ? summary : 'Updated your project',
        ...(reason === undefined ? {} : { reason }),
      }),
    };
  } catch {
    return null;
  }
}

/** A one-file `write_file` call (the tool was removed for `write_files`, PRODUCT-REVIEW §1) as `write_files`. */
function asWriteFiles(toolCall: LanguageModelV4ToolCall): LanguageModelV4ToolCall | null {
  try {
    const input = JSON.parse(toolCall.input) as Record<string, unknown>;
    const { path, content, summary, reason } = input;
    if (typeof path !== 'string' || typeof content !== 'string') {
      return null;
    }
    return {
      ...toolCall,
      toolName: 'write_files',
      input: JSON.stringify({
        files: [{ path, content }],
        summary: typeof summary === 'string' && summary.trim() ? summary : 'Updated your project',
        ...(reason === undefined ? {} : { reason }),
      }),
    };
  } catch {
    return null;
  }
}

/**
 * CHAT-RELIABILITY-PLAN R3.2: a call to a tool this lane doesn't have. A misspelled name is corrected; an editing
 * tool in the quick or ask lane becomes `switch_to_build` (the existing hand-off, which keeps credits and scope
 * right). Anything else stays invalid: the model gets the error as the tool's result and can recover.
 */
export function repairToolCall(
  toolCall: LanguageModelV4ToolCall,
  error: NoSuchToolError | InvalidToolInputError,
  available: readonly string[],
): LanguageModelV4ToolCall | null {
  if (!NoSuchToolError.isInstance(error)) {
    return null;
  }
  const name = normalizeToolName(toolCall.toolName);
  if (name !== toolCall.toolName && available.includes(name)) {
    return { ...toolCall, toolName: name };
  }
  if (name === 'edit_file' && available.includes('edit_files')) {
    const converted = asEditFiles(toolCall);
    if (converted) {
      return converted;
    }
  }
  if (name === 'write_file' && available.includes('write_files')) {
    const converted = asWriteFiles(toolCall);
    if (converted) {
      return converted;
    }
  }
  if (available.includes(SWITCH_TOOL) && BUILD_TOOLS.has(name)) {
    return {
      ...toolCall,
      toolName: SWITCH_TOOL,
      input: JSON.stringify({ why: `Needs ${name}, which only the design mode has.` }),
    };
  }
  return null;
}

/** A tool call the model got wrong. The SDK hands these back to the model as the call's result, so they must not
 * fail the run. AI SDK v7 gives the UI stream an invalid call's error already as text ("AI_NoSuchToolError: …"):
 * missing that failed two first builds on 2026-10-16 when the model called a tool it had just lost. */
export function isRecoverableToolError(error: unknown): boolean {
  if (typeof error === 'string') {
    return /^AI_(NoSuchToolError|InvalidToolInputError)\b/.test(error);
  }
  return NoSuchToolError.isInstance(error) || InvalidToolInputError.isInstance(error);
}
