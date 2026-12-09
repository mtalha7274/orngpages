import type { AgentUIMessage } from '@repo/shared/agent';
import { Clock } from 'lucide-react';

/**
 * Messages added while the AI works, stacked on top of the message box until the AI takes them in at its next step
 * (then they join the conversation where it read them). Several stack in the order they were sent.
 */
export function WaitingMessages({ messages }: { messages: AgentUIMessage[] }) {
  if (messages.length === 0) return null;
  return (
    <ul aria-label="Waiting to be sent" className="mx-3 -mb-2 flex flex-col gap-1.5 pb-3.5">
      {messages.map((message) => {
        const text = message.parts
          .map((part) => (part.type === 'text' ? part.text : ''))
          .join('\n')
          .trim();
        return (
          <li
            key={message.id}
            className="flex animate-in items-start gap-2.5 rounded-xl bg-mist px-3 py-2 text-[13px] duration-300 fade-in slide-in-from-bottom-1"
          >
            <Clock aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 [overflow-wrap:anywhere]">{text}</span>
              <span className="text-[11px] text-muted-foreground">
                Goes in when the AI finishes its current step
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
