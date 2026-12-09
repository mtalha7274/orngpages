import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * MCP-FIRST-PLAN MF1.1: site-wide switches our team sets in the admin (`builderChat.enabled`: the builder's AI chat).
 * A missing row means the setting's default. Every change is audited by the admin controller (`platform.setting`).
 */
@Entity('platform_settings')
export class PlatformSettingEntity {
  @PrimaryColumn({ type: 'text', primaryKeyConstraintName: 'PK_platform_settings' })
  key!: string;

  @Column('jsonb')
  value!: unknown;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date;

  /** The admin's reason line names who on the team did it (the login is shared); this is the admin account id. */
  @Column({ type: 'text', nullable: true })
  updatedBy!: string | null;
}
