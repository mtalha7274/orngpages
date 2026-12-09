import {
  ACCOUNT_FEATURE_IDS,
  ACCOUNT_FEATURES,
  type AccountFeature,
  featureOn,
  featureSettingKey,
  featuresOf,
} from '@repo/shared';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { UserEntity } from '../database/entities';
import {
  PLATFORM_SETTING_DEFAULTS,
  type PlatformSettingKey,
  PlatformSettingsService,
} from '../platform/platform-settings.service';

/** One account's two lists (`users.features`, `users.featuresOff`). */
type AccountLists = Pick<UserEntity, 'features' | 'featuresOff'>;

/** Where a feature's switch for everyone is kept, as a known setting. */
export function featureKey(feature: AccountFeature): PlatformSettingKey {
  const key = featureSettingKey(feature);
  if (!(key in PLATFORM_SETTING_DEFAULTS)) throw new Error(`feature.unknown_setting ${key}`);
  return key as PlatformSettingKey;
}

/**
 * CLONE-IMPORT-PLAN AF1.2, admin features (you, 2026-12-07): which features an owner has. Each feature's switch for
 * everyone (`platform_settings`, cached 30 s), unless the account is on its other list: `featuresOff` while it's on,
 * `features` while it's off. `/me`, the guards, MCP's sign-in and the AI chat all ask here or use the same rule.
 */
@Injectable()
export class AccountFeaturesService {
  constructor(
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    private readonly settings: PlatformSettingsService,
  ) {}

  /** Each feature's switch for everyone. */
  async everyone(): Promise<Record<AccountFeature, boolean>> {
    const values = await Promise.all(
      ACCOUNT_FEATURE_IDS.map((id) => this.settings.get(featureKey(id))),
    );
    return Object.fromEntries(
      ACCOUNT_FEATURE_IDS.map((id, index) => [id, values[index]]),
    ) as Record<AccountFeature, boolean>;
  }

  /** The features of an account already loaded. */
  async of(account: AccountLists): Promise<AccountFeature[]> {
    return featuresOf(await this.everyone(), account);
  }

  async list(userId: string): Promise<AccountFeature[]> {
    const user = await this.lists(userId);
    return user ? this.of(user) : [];
  }

  async has(userId: string, feature: AccountFeature): Promise<boolean> {
    const everyone = await this.settings.get(featureKey(feature));
    const user = await this.lists(userId);
    return user ? featureOn(feature, everyone, user) : false;
  }

  /** Admin only (audited by the caller). Returns the value it had before. */
  setEveryone(
    feature: AccountFeature,
    enabled: boolean,
    updatedBy: string | null,
  ): Promise<boolean> {
    return this.settings.set(featureKey(feature), enabled, updatedBy);
  }

  /**
   * Admin only (audited by the caller): puts an account on a feature's `on` list (it has the feature while it's off
   * for everyone) or `off` list (it doesn't while it's on), or takes it off. Returns false when nothing changed.
   */
  async setAccount(
    userId: string,
    feature: AccountFeature,
    list: 'on' | 'off',
    enabled: boolean,
  ): Promise<boolean> {
    const user = await this.users.findOneOrFail({
      where: { id: userId },
      select: { id: true, features: true, featuresOff: true },
    });
    const column = list === 'on' ? 'features' : 'featuresOff';
    const current = user[column];
    if (current.includes(feature) === enabled) return false;
    const next = enabled ? [...current, feature] : current.filter((id) => id !== feature);
    // An account is on one list of a feature at most.
    const other = list === 'on' ? 'featuresOff' : 'features';
    await this.users.update(userId, {
      [column]: next,
      ...(enabled ? { [other]: user[other].filter((id) => id !== feature) } : {}),
    });
    return true;
  }

  /** A feature's name and description, for the admin. */
  static describe(feature: AccountFeature) {
    return ACCOUNT_FEATURES[feature];
  }

  private lists(userId: string): Promise<AccountLists | null> {
    return this.users.findOne({
      where: { id: userId },
      select: { id: true, features: true, featuresOff: true },
    });
  }
}
