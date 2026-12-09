import { AgentAvatar } from '@/components/agent/AgentAvatar';

export function FullPageSpinner({ label = 'Loading' }: { label?: string }) {
  return (
    <output className="flex min-h-dvh animate-[rise_0.6s_var(--ease-spring)_0.15s_both] items-center justify-center">
      <span aria-hidden>
        <AgentAvatar state="thinking" size="lg" />
      </span>
      <span className="sr-only">{label}</span>
    </output>
  );
}
