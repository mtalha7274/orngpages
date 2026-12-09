import { createHash } from 'node:crypto';
import { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  CodeVersionEntity,
  ENTITIES,
  McpClientEntity,
  McpGrantEntity,
  McpGrantProjectEntity,
  McpTokenEntity,
  McpToolCallEntity,
  ProjectEntity,
  UserEntity,
} from '../../src/database/entities';
import { McpCleanupService } from '../../src/mcp/worker/mcp-cleanup.service';
import { projectFactory, userFactory } from '../factories';
import { closeResetStateConnection, resetState } from './reset';

/** MCP-SERVER-PLAN MC3: migration 079's tables, and what goes with a project or an account. */
describe('MCP data model (MCP-SERVER-PLAN MC3)', () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
  });

  afterEach(async () => {
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await closeResetStateConnection();
  });

  async function connected() {
    const user = await userFactory(dataSource)();
    const [first, second] = await Promise.all([
      projectFactory(dataSource)({ userId: user.id }),
      projectFactory(dataSource)({ userId: user.id }),
    ]);
    const client = await dataSource.getRepository(McpClientEntity).save(
      dataSource.getRepository(McpClientEntity).create({
        clientId: `dcr_${uuidv7()}`,
        kind: 'dcr',
        name: 'Claude Code',
        redirectUris: ['http://localhost/callback'],
      }),
    );
    const grant = await dataSource.getRepository(McpGrantEntity).save(
      dataSource.getRepository(McpGrantEntity).create({
        userId: user.id,
        clientId: client.id,
        scopes: ['projects:read', 'projects:write'],
      }),
    );
    await dataSource.getRepository(McpGrantProjectEntity).save([
      { grantId: grant.id, projectId: first.id },
      { grantId: grant.id, projectId: second.id },
    ]);
    await dataSource.getRepository(McpTokenEntity).save(
      dataSource.getRepository(McpTokenEntity).create({
        grantId: grant.id,
        kind: 'access',
        tokenHash: createHash('sha256').update(uuidv7()).digest(),
        familyId: uuidv7(),
        expiresAt: new Date(Date.now() + 3_600_000),
      }),
    );
    await dataSource.getRepository(McpToolCallEntity).save(
      dataSource.getRepository(McpToolCallEntity).create({
        grantId: grant.id,
        userId: user.id,
        projectId: first.id,
        tool: 'list_files',
        ok: true,
        durationMs: 12,
      }),
    );
    return { user, first, second, client, grant };
  }

  it('reads back what it stores (scopes as an array, hashes as bytes)', async () => {
    const { grant } = await connected();
    const stored = await dataSource.getRepository(McpGrantEntity).findOneByOrFail({ id: grant.id });
    expect(stored.scopes).toEqual(['projects:read', 'projects:write']);
    expect(stored.allProjects).toBe(false);
    const token = await dataSource
      .getRepository(McpTokenEntity)
      .findOneByOrFail({ grantId: grant.id });
    expect(Buffer.isBuffer(token.tokenHash)).toBe(true);
    expect(token.tokenHash).toHaveLength(32);
  });

  it('drops a deleted project from the connection and keeps the audit row', async () => {
    const { first, second, grant } = await connected();
    await dataSource.getRepository(ProjectEntity).delete(first.id);
    const left = await dataSource
      .getRepository(McpGrantProjectEntity)
      .findBy({ grantId: grant.id });
    expect(left.map((row) => row.projectId)).toEqual([second.id]);
    expect(await dataSource.getRepository(McpToolCallEntity).countBy({ projectId: first.id })).toBe(
      1,
    );
  });

  it('removes connections, tokens and their audit with the account', async () => {
    const { user, grant } = await connected();
    await dataSource.getRepository(UserEntity).delete(user.id);
    expect(await dataSource.getRepository(McpGrantEntity).countBy({ id: grant.id })).toBe(0);
    expect(await dataSource.getRepository(McpTokenEntity).countBy({ grantId: grant.id })).toBe(0);
    expect(await dataSource.getRepository(McpToolCallEntity).countBy({ grantId: grant.id })).toBe(
      0,
    );
  });

  it('stores an outside change with its source and app name', async () => {
    const { user, first } = await connected();
    const version = await dataSource.getRepository(CodeVersionEntity).save(
      dataSource.getRepository(CodeVersionEntity).create({
        projectId: first.id,
        userId: user.id,
        source: 'EXTERNAL',
        externalClient: 'Claude Code',
        summary: 'Added an FAQ',
        files: [],
        contentVersion: 1,
      }),
    );
    const stored = await dataSource
      .getRepository(CodeVersionEntity)
      .findOneByOrFail({ id: version.id });
    expect(stored).toMatchObject({ source: 'EXTERNAL', externalClient: 'Claude Code' });
  });

  it('the nightly cleanup keeps what is recent and removes what has run out', async () => {
    const { grant, client } = await connected();
    const old = new Date(Date.now() - 91 * 86_400_000);
    await dataSource
      .getRepository(McpToolCallEntity)
      .update({ grantId: grant.id }, { createdAt: old });
    await dataSource
      .getRepository(McpTokenEntity)
      .update({ grantId: grant.id }, { expiresAt: new Date(Date.now() - 2 * 86_400_000) });
    const lonely = await dataSource.getRepository(McpClientEntity).save(
      dataSource.getRepository(McpClientEntity).create({
        clientId: `dcr_${uuidv7()}`,
        kind: 'dcr',
        name: 'Never connected',
        redirectUris: ['http://localhost/cb'],
        createdAt: new Date(Date.now() - 2 * 86_400_000),
      }),
    );
    const removed = await new McpCleanupService(dataSource).run();
    expect(removed).toMatchObject({ toolCalls: 1, tokens: 1, clients: 1, grants: 0 });
    expect(await dataSource.getRepository(McpClientEntity).countBy({ id: lonely.id })).toBe(0);
    // The connected app and its live grant stay.
    expect(await dataSource.getRepository(McpClientEntity).countBy({ id: client.id })).toBe(1);
    expect(await dataSource.getRepository(McpGrantEntity).countBy({ id: grant.id })).toBe(1);
  });
});
