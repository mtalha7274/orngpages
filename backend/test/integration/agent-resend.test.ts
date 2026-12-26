import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { describe, expect, it } from 'vitest';
import { TokenService } from '../../src/auth/token.service';
import { AgentMessageEntity, AgentRunEntity } from '../../src/database/entities';
import { agentWorld } from '../agent-world';

const body = () => ({
  message: { id: uuidv7(), text: 'What can you do?', sectionRefs: [], attachmentAssetIds: [] },
  idempotencyKey: uuidv7(),
  clientTimezone: 'UTC',
});

/** "Send again" posts the same message once more: the server must run it once, and must run it. */
describe('a message sent again under the same id', () => {
  const world = agentWorld();

  const post = async (
    projectId: string,
    userId: string,
    sessionId: string,
    sent: ReturnType<typeof body>,
  ) => {
    const token = world.testApp.app
      .get(TokenService)
      .signAccessToken({ sub: userId, sid: uuidv7() });
    const res = await request(world.testApp.app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/sessions/${sessionId}/messages`)
      .set('Authorization', `Bearer ${token}`)
      .send(sent)
      .expect(202);
    return res.body as { runId: string; disposition: string };
  };

  it('answers with the first run when only the answer was lost', async () => {
    const { user, project, client } = await world.setUp();
    const session = await client.createSession();
    world.testApp.models.enqueueText('Plenty.');
    const sent = body();
    const first = await post(project.id, user.id, session.id, sent);
    await world.status(first.runId, 'COMPLETED');
    const again = await post(project.id, user.id, session.id, sent);
    expect(again.runId).toBe(first.runId);
    expect(await world.dataSource.getRepository(AgentRunEntity).count()).toBe(1);
    expect(world.testApp.models.chatCalls).toBe(1);
  });

  it('starts the run when the first try stored the message but never started one', async () => {
    const { user, project, client } = await world.setUp();
    const session = await client.createSession();
    const sent = body();
    const runId = uuidv7();
    await world.dataSource.getRepository(AgentMessageEntity).insert({
      id: sent.message.id,
      sessionId: session.id,
      projectId: project.id,
      runId,
      role: 'user',
      parts: [{ type: 'text', text: sent.message.text }],
      metadata: { createdAt: new Date().toISOString(), runId, status: 'complete' },
    });
    world.testApp.models.enqueueText('Plenty.');
    const again = await post(project.id, user.id, session.id, sent);
    expect(again).toMatchObject({ runId, disposition: 'started' });
    await world.status(runId, 'COMPLETED');
    expect(world.testApp.models.chatCalls).toBe(1);
  });
});
