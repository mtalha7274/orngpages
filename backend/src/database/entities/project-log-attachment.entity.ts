import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AppendOnlyEntity } from '../base.entity';
import { ProjectLogEntryEntity } from './project-log-entry.entity';
import { ProjectEntity } from './project.entity';

/**
 * YOUR-AI-PLAN YA1.2: an image or text file the owner (or a member) attached to a message for their AI. Private to the
 * message: its file sits under `assets/<projectId>/_log/<id>/`, read only through the signed-in API and the MCP, never
 * linked from the site (the code store refuses `_log/` links). It goes on its own (YA1.3) unless saved to the site's
 * images (YA1.4), which makes an independent project image. The row stays after expiry, so the message keeps the name.
 */
@Entity('project_log_attachments')
@Index('IDX_project_log_attachments_entry', ['entryId'])
@Index('IDX_project_log_attachments_project', ['projectId', 'createdBy'])
export class ProjectLogAttachmentEntity extends AppendOnlyEntity {
  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  /** The message it went with; null while it waits in the composer. */
  @Column('uuid', { nullable: true })
  entryId!: string | null;

  @ManyToOne(() => ProjectLogEntryEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'entryId' })
  entry!: ProjectLogEntryEntity | null;

  @Column('text')
  kind!: 'image' | 'text';

  @Column('text')
  name!: string;

  @Column('text')
  mimeType!: string;

  @Column('int')
  bytes!: number;

  @Column('int', { nullable: true })
  width!: number | null;

  @Column('int', { nullable: true })
  height!: number | null;

  @Column('int', { nullable: true })
  chars!: number | null;

  /** Images: the original as uploaded (what a save to the site copies). Null once expired. */
  @Column('text', { nullable: true })
  storageKey!: string | null;

  /** Images: the WebP the AI and the panel see (longest side `LOG_IMAGE_PREVIEW_PX`). Null once expired. */
  @Column('text', { nullable: true })
  previewKey!: string | null;

  /** Text files: the text (the chat's FA rules). Null once expired. */
  @Column('text', { nullable: true })
  text!: string | null;

  /** YA1.4: the project image it was saved as (YA0.5). */
  @Column('uuid', { nullable: true })
  savedAssetId!: string | null;

  /** When it goes (YA1.3), once sent: 90 days after sending, 30 after the AI read it. */
  @Column('timestamptz', { nullable: true })
  expiresAt!: Date | null;

  @Column('timestamptz', { nullable: true })
  expiredAt!: Date | null;

  /** Who attached it: only they can send it. */
  @Column('uuid')
  createdBy!: string;
}
