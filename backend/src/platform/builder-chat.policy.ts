import { featureOn } from '@repo/shared';
import { ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { AppConfigService } from '../config/app-config.service';
import { UserEntity } from '../database/entities';
import { PlatformSettingsService } from './platform-settings.service';

/** MF1.3: the answer every way into the AI chat gives while it's off for this account. */
export const BUILDER_CHAT_OFF = 'BUILDER_CHAT_OFF';

/** OPEN-SOURCE-PLAN OS2.2.3: a self-hosted install's chat without an AI key. */
export const AI_NOT_SET_UP = 'AI_NOT_SET_UP';

/**
 * MCP-FIRST-PLAN MF1.1 (MF0.1): whether an account has the builder's AI chat. Off until the admin switches it on for
 * everyone (YOUR-AI-PLAN YA6.2); accounts with the `builderChat` feature ("Keep the AI chat") keep it either way. The one place
 * this is decided: the API's gates, `/me`, the MCP tool list and the admin all ask here.
 */
@Injectable()
export class BuilderChatPolicy {
  constructor(
    private readonly settings: PlatformSettingsService,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    private readonly config: AppConfigService,
  ) {}

  /** The site-wide switch alone. */
  async siteWide(): Promise<boolean> {
    return this.settings.get('builderChat.enabled');
  }

  /**
   * For an account already loaded (its raw lists). The admin's Features rule (2026-12-07): on for everyone unless the
   * account is on the chat's "off" list; off for everyone unless it's on the "on" list ("Keep the AI chat" before).
   */
  async enabledFor(user: {
    features: readonly string[];
    featuresOff?: readonly string[];
  }): Promise<boolean> {
    return featureOn('builderChat', await this.siteWide(), {
      features: user.features,
      featuresOff: user.featuresOff ?? [],
    });
  }

  async enabledForUserId(userId: string): Promise<boolean> {
    const user = await this.users.findOne({
      where: { id: userId },
      select: { id: true, features: true, featuresOff: true },
    });
    return user ? this.enabledFor(user) : this.siteWide();
  }

  /** An AI key is set (or the fake model runs): what the chat needs before it can be on. */
  aiReady(): boolean {
    const { AI_API_KEY, AI_FAKE_MODEL } = this.config.get('ai');
    return Boolean(AI_API_KEY) || AI_FAKE_MODEL;
  }

  /** Refuses with 409 `BUILDER_CHAT_OFF` while the chat is off for this account. */
  async assertEnabled(userId: string): Promise<void> {
    // OS2.2.3: refused up front, not halfway through a run in the worker.
    if (this.config.get('core').SINGLE_OWNER && !this.aiReady()) {
      throw new ConflictException({
        code: AI_NOT_SET_UP,
        message: 'The AI chat needs an AI key. Add one on the Keys page.',
      });
    }
    if (await this.enabledForUserId(userId)) return;
    throw new ConflictException({
      code: BUILDER_CHAT_OFF,
      message: 'The AI chat is off. Connect your own AI to keep building this site.',
    });
  }
}
