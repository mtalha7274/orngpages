import type { AdminMe } from '@repo/shared/admin';
import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { PRODUCT_NAME } from '@repo/shared';
import { BlobMark } from '@/components/layout';
import { Button, ErrorBox, Field, Input } from '@/components/ui';
import { api } from '@/lib/api';

/** The team's one fixed login (ADMIN_EMAIL / ADMIN_PASSWORD_HASH in the backend env). */
export function Login({ onSignedIn }: { onSignedIn: (me: AdminMe) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const login = useMutation({
    mutationFn: () => api<AdminMe>('/login', { method: 'POST', body: { email, password } }),
    onSuccess: onSignedIn,
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    login.mutate();
  };
  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <form
        onSubmit={submit}
        className="border-line/70 bg-panel flex w-full max-w-sm animate-page flex-col gap-5 rounded-[1.75rem] border p-7 shadow-elevated"
      >
        <div className="flex flex-col items-center gap-3 text-center">
          <BlobMark size="lg" />
          <div>
            <h1 className="text-2xl font-bold">{PRODUCT_NAME} admin</h1>
            <p className="mt-1 text-sm text-muted">For our team. Every change is logged.</p>
          </div>
        </div>
        <Field label="Email">
          <Input
            type="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
        </Field>
        <Field label="Password">
          <Input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </Field>
        {login.isError && (
          <ErrorBox
            error={
              (login.error as { status?: number }).status === 404
                ? new Error(
                    'The admin login isn’t set up for this environment. See docs/runbooks/admin.md.',
                  )
                : login.error
            }
          />
        )}
        <Button type="submit" variant="primary" className="h-11" disabled={login.isPending}>
          {login.isPending ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
    </main>
  );
}
