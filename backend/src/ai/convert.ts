import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';
import type { LlmMessage, LlmToolDef } from './types';

function toOpenAiContent(content: LlmMessage['content']): ChatCompletionMessageParam['content'] {
  if (typeof content === 'string') {
    return content;
  }
  return content.map((part) =>
    part.type === 'text'
      ? { type: 'text' as const, text: part.text }
      : { type: 'image_url' as const, image_url: { url: part.url } },
  );
}

/** `LlmMessage[]` → the OpenAI-compatible wire shape xAI's chat completions endpoint expects. */
export function toOpenAiMessages(messages: LlmMessage[]): ChatCompletionMessageParam[] {
  return messages.map((message): ChatCompletionMessageParam => {
    if (message.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: message.toolCallId ?? '',
        content:
          typeof message.content === 'string' ? message.content : JSON.stringify(message.content),
      };
    }
    if (message.role === 'assistant' && message.toolCalls && message.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content:
          typeof message.content === 'string' && message.content.length > 0
            ? message.content
            : null,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function' as const,
          function: { name: call.name, arguments: JSON.stringify(call.arguments) },
        })),
      };
    }
    return {
      role: message.role,
      content: toOpenAiContent(message.content),
    } as ChatCompletionMessageParam;
  });
}

export function toOpenAiTools(tools: LlmToolDef[] | undefined): ChatCompletionTool[] | undefined {
  if (!tools || tools.length === 0) {
    return undefined;
  }
  return tools.map((tool) => ({
    type: 'function' as const,
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }));
}
