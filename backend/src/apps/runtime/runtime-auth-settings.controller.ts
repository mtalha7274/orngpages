import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Patch,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import { AppAuthSchema, type AppAuth } from '@repo/shared/app';
import { z } from 'zod';
import { CurrentProject } from '../../auth/current-project.decorator';
import { CurrentUser, type CurrentUserPayload } from '../../auth/current-user.decorator';
import { NeedsRight, ProjectAccessGuard } from '../../auth/project-access.guard';
import { CodeStoreService } from '../../code/code-store.service';
import type { ProjectEntity } from '../../database/entities';

const AUTH_PATH = 'app/auth.json';
const DEFAULT_AUTH: AppAuth = AppAuthSchema.parse({ version: 1 });

const UpdateSchema = z
  .object({
    signup: z.enum(['open', 'closed']).optional(),
    previewSignIn: z.enum(['instant', 'email']).optional(),
  })
  .strict();

/** What Cloud → Users → Sign-in shows: the sign-in methods (email only, for now) and their settings. */
export interface AuthSettings {
  methods: { id: 'email'; enabled: boolean }[];
  signup: AppAuth['signup'];
  previewSignIn: AppAuth['previewSignIn'];
  /** False until the app has accounts set up (`app/auth.json`); the first change sets it up. */
  configured: boolean;
  /** The roles an account can have (Cloud → Users edits them), and the one new accounts get. */
  roles: string[];
  defaultRole: string;
}

/** CAPABILITIES-PLAN CB14: the app's sign-in settings, kept in `app/auth.json` (saved as a new version, like a code edit). */
@Controller('projects/:projectId/app/auth')
@UseGuards(ProjectAccessGuard)
export class RuntimeAuthSettingsController {
  constructor(private readonly code: CodeStoreService) {}

  @Get()
  @NeedsRight('view')
  async settings(@CurrentProject() project: ProjectEntity): Promise<AuthSettings> {
    return this.toSettings(await this.current(project.id));
  }

  @Patch()
  @NeedsRight('code')
  async update(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: unknown,
  ): Promise<AuthSettings> {
    const change = UpdateSchema.safeParse(body);
    if (!change.success) throw new BadRequestException('Invalid sign-in settings');
    const current = await this.current(project.id);
    const next = AppAuthSchema.parse({ ...(current ?? DEFAULT_AUTH), ...change.data });
    const result = await this.code.applyEdits(
      project.id,
      project.userId,
      [{ kind: 'write', path: AUTH_PATH, content: `${JSON.stringify(next, null, 2)}\n` }],
      { source: 'OWNER', summary: 'Changed the sign-in settings', userId: user.id },
    );
    if (!result.ok)
      throw new UnprocessableEntityException({
        code: 'EDIT_FAILED',
        message: "The sign-in settings couldn't be saved. Try again.",
      });
    return this.toSettings(next);
  }

  private async current(projectId: string): Promise<AppAuth | null> {
    const raw = (await this.code.readFiles(projectId)).get(AUTH_PATH);
    if (!raw) return null;
    try {
      return AppAuthSchema.parse(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  private toSettings(auth: AppAuth | null): AuthSettings {
    const shown = auth ?? DEFAULT_AUTH;
    return {
      methods: [{ id: 'email', enabled: true }],
      signup: shown.signup,
      previewSignIn: shown.previewSignIn,
      configured: auth !== null,
      roles: shown.roles,
      defaultRole: shown.defaultRole,
    };
  }
}
