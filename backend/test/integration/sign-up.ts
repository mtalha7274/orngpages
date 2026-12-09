import request from 'supertest';
import type { TestApp } from '../test-app';

/** The token in the newest verification email sent to `email`. */
export function verificationToken(testApp: TestApp, email: string): string {
  const mail = testApp.mail.sent.filter(
    (message) => message.to === email && message.subject === 'Verify your email',
  );
  const html = mail.at(-1)?.html ?? '';
  return new URL(html.match(/href="([^"]+)"/)![1]!).searchParams.get('token')!;
}

/** Signup doesn't sign in: signs up, opens the verification link, and returns the session it gives. */
export async function signUpVerified(
  testApp: TestApp,
  email: string,
  agent: ReturnType<typeof request.agent> = request.agent(testApp.app.getHttpServer()),
): Promise<{ accessToken: string; response: request.Response }> {
  await agent
    .post('/api/v1/auth/signup')
    .send({ email, password: 'correcthorsebattery' })
    .expect(201);
  const response = await agent
    .post('/api/v1/auth/verify-email')
    .send({ token: verificationToken(testApp, email) })
    .expect(200);
  return { accessToken: response.body.accessToken as string, response };
}
