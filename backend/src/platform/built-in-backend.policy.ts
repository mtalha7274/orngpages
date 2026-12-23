import { featureOn } from '@repo/shared';
import { type CapabilityId, usesBuiltInBackend } from '@repo/shared/app';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { UserEntity } from '../database/entities';
import { PlatformSettingsService } from './platform-settings.service';

/** What an owner, or the AI for them, is told while our own backend is off. */
export const BUILT_IN_BACKEND_OFF = {
  code: 'BUILT_IN_BACKEND_OFF',
  message:
    "The built-in database, sign-in and file storage are off for new projects. This project keeps them in the owner's own Supabase, connected on its Supabase tab.",
} as const;

/**
 * EXTERNAL-BACKEND-PLAN EB8: whether a project may use our own database, visitor sign-in and file storage. The one place
 * this is decided: the capabilities, the code store, the chat's agent and the MCP server all ask here.
 */
@Injectable()
export class BuiltInBackendPolicy {
  constructor(
    private readonly settings: PlatformSettingsService,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
  ) {}

  /** The account's switch: what a new project of theirs gets. */
  async enabledForUserId(userId: string): Promise<boolean> {
    const everyone = await this.settings.get('feature.builtInBackend.everyone');
    const user = await this.users.findOne({
      where: { id: userId },
      select: { id: true, features: true, featuresOff: true },
    });
    return user ? featureOn('builtInBackend', everyone, user) : everyone;
  }

  /** EB8.1: a project already on ours keeps it. `userId` is its owner's, whoever asks. */
  async allows(project: {
    userId: string;
    capabilities?: readonly CapabilityId[] | null;
    dataHomeId?: string | null;
  }): Promise<boolean> {
    return usesBuiltInBackend(project) || this.enabledForUserId(project.userId);
  }
}
