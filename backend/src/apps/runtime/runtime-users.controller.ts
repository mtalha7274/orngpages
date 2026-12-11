import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { AppAuthSchema, type AppUser } from '@repo/shared/app';
import { z } from 'zod';
import { uuidv7 } from 'uuidv7';
import { NeedsRight, ProjectAccessGuard } from '../../auth/project-access.guard';
import { CurrentProject } from '../../auth/current-project.decorator';
import type { ProjectEntity } from '../../database/entities';
import { type AppScope, AppDbService } from '../app-db.service';
import { AppAllowanceService, assertRoom } from '../usage/app-allowance.service';
import { CodeStoreService } from '../../code/code-store.service';
import { StorageService } from '../../storage/storage.service';
import { stateGet, statePut } from './runtime-state';
import { tokenHash } from './runtime-auth.service';
import { removeVisitor } from './visitor-removal';

function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new BadRequestException('Invalid request');
  return parsed.data;
}

/** Owner management is separate from the visitor API; visitors can never assign their own roles. */
@NeedsRight('customers')
@Controller('projects/:projectId/app/users')
@UseGuards(ProjectAccessGuard)
export class RuntimeUsersController {
  constructor(
    private readonly db: AppDbService,
    private readonly code: CodeStoreService,
    private readonly storage: StorageService,
    private readonly allowances: AppAllowanceService,
  ) {}
  /** Provision a closed-signup account; visitors still prove email ownership via magic link. */
  @Post() async create(@CurrentProject() project: ProjectEntity, @Body() body: unknown) {
    const input = parseInput(
      z.object({
        email: z.email().max(254),
        role: z.string().optional(),
        env: z.enum(['live', 'preview']).default('live'),
      }),
      body,
    );
    const file = (await this.code.readFiles(project.id)).get('app/auth.json');
    const auth = file ? AppAuthSchema.parse(JSON.parse(file)) : null;
    const role = input.role ?? auth?.defaultRole;
    if (!auth || !role || !auth.roles.includes(role))
      throw new BadRequestException('Role is not declared in app/auth.json');
    const email = input.email.toLowerCase();
    const allowance = await this.allowances.allowance(project.id, input.env);
    return this.db.withDataScope(project.id, input.env, async (s) => {
      await s.manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        `${project.id}:${input.env}:login`,
      ]);
      const key = tokenHash(email);
      if (await stateGet(s, 'user', key))
        throw new ConflictException('Visitor account already exists');
      await assertRoom(s, 'accounts', allowance);
      const user: AppUser = { id: uuidv7(), email, role };
      await statePut(s, 'user', key, user);
      return user;
    });
  }
  @Get() async list(@CurrentProject() project: ProjectEntity, @Query('env') env = 'live') {
    const parsed = parseInput(z.enum(['live', 'preview']), env);
    return this.db.withDataScope(project.id, parsed, async (s) => {
      const rows = await s.manager.query<{ value: AppUser }[]>(
        `SELECT value FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND kind='user' AND ("expiresAt" IS NULL OR "expiresAt">now()) ORDER BY key LIMIT 100`,
        [s.projectId, s.env],
      );
      return rows.map((r) => r.value);
    });
  }
  /** Cloud → Users: the owner edits an account's email or role. A new email signs the account out everywhere (its
   * sessions belong to the old address); the person signs in again with the new one. */
  @Patch(':id') async update(
    @CurrentProject() project: ProjectEntity,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const input = parseInput(
      z
        .object({
          email: z.email().max(254).optional(),
          role: z.string().optional(),
          env: z.enum(['live', 'preview']).default('live'),
        })
        .refine((value) => value.email !== undefined || value.role !== undefined),
      body,
    );
    if (input.role !== undefined) {
      const file = (await this.code.readFiles(project.id)).get('app/auth.json');
      const auth = file ? AppAuthSchema.parse(JSON.parse(file)) : null;
      if (!auth?.roles.includes(input.role) || input.role === 'owner')
        throw new BadRequestException('Role is not declared in app/auth.json');
    }
    return this.db.withDataScope(project.id, input.env, async (s) => {
      await s.manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        `${project.id}:${input.env}:login`,
      ]);
      const current = await this.find(s, id);
      const email = input.email?.toLowerCase() ?? current.value.email;
      const user: AppUser = { ...current.value, email, role: input.role ?? current.value.role };
      const key = tokenHash(email);
      if (key === current.key) {
        await statePut(s, 'user', key, user);
        return user;
      }
      if (await stateGet(s, 'user', key))
        throw new ConflictException('Another account already uses that email');
      await s.manager.query(
        `DELETE FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND ((kind='user' AND key=$3) OR (kind IN ('session','login') AND value->>'userKey'=$3))`,
        [s.projectId, s.env, current.key],
      );
      await statePut(s, 'user', key, user);
      return user;
    });
  }
  /** Cloud → Users: remove an account and everything it owns, exactly as when the person deletes it themselves. */
  @Delete(':id') async remove(
    @CurrentProject() project: ProjectEntity,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('env') env = 'live',
  ) {
    const parsed = parseInput(z.enum(['live', 'preview']), env);
    // SHARED-DATA-PLAN SD4: a project using another's data manages its home's accounts.
    const dataId = await this.db.dataProjectId(project.id);
    const user = await this.db.withAppScope(
      dataId,
      parsed,
      async (s) => (await this.find(s, id)).value,
    );
    await removeVisitor(this.db, this.storage, dataId, parsed, user);
    return { ok: true };
  }
  @Delete(':id/sessions') async revoke(
    @CurrentProject() project: ProjectEntity,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('env') env = 'live',
  ) {
    const parsed = parseInput(z.enum(['live', 'preview']), env);
    await this.db.withDataScope(project.id, parsed, async (s) => {
      await s.manager.query(
        `DELETE FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND kind='session' AND value->>'userKey' IN (SELECT key FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND kind='user' AND value->>'id'=$3)`,
        [s.projectId, s.env, id],
      );
    });
    return { ok: true };
  }
  private async find(s: AppScope, id: string): Promise<{ key: string; value: AppUser }> {
    const rows = await s.manager.query<{ key: string; value: AppUser }[]>(
      `SELECT key,value FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND kind='user' AND value->>'id'=$3`,
      [s.projectId, s.env, id],
    );
    if (!rows[0]) throw new NotFoundException('Account not found');
    return rows[0];
  }
}
