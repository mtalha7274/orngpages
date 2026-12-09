interface EnvErrorScreenProps {
  message: string;
}

export function EnvErrorScreen({ message }: EnvErrorScreenProps) {
  return (
    <main className="mx-auto max-w-2xl p-6 font-mono text-sm">
      <h1 className="mb-4 text-lg font-bold text-destructive">Invalid environment configuration</h1>
      <p className="mb-4">
        Fix these values in <code>frontend/.env</code> or the root <code>.env</code>, then restart{' '}
        <code>pnpm dev</code>.
      </p>
      <pre className="overflow-x-auto rounded-md bg-muted p-4 whitespace-pre-wrap text-foreground">
        {message}
      </pre>
    </main>
  );
}
