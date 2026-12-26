import {
  checkDetails,
  type DetailsAnswer,
  DetailsSubmissionSchema,
  type DetailsSubmission,
  settingsPatchFromDetails,
} from '@repo/shared/agent';
import { scrubSecrets } from '@repo/shared/app';
import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { ProjectEntity } from '../../database/entities';
import { parseStoreSettings, storePatchFromDetails } from '../../apps/store/store-core';
import { lockProject } from '../../database/lock-project';
import { withTx } from '../../database/with-tx';
import { saveSiteSettings } from '../../projects/save-site-settings';
import { MessageStore } from '../messages/message-store';

/**
 * APP-INTENT-PLAN AD10: a details form, saved without an AI call. Values are checked by type (the same check as the
 * form); business details go straight to the site settings, the same way as `update_site_settings`. The answer that
 * comes back is sent with the owner's next chat message, so the AI puts the values on the page as data.
 */
@Injectable()
export class DetailsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly messages: MessageStore,
  ) {}

  /** `owner`: whether the owner fills it in; the store's own details are theirs alone, as in `update_store_settings`. */
  async save(
    project: ProjectEntity,
    raw: DetailsSubmission,
    owner: boolean,
  ): Promise<{ answer: DetailsAnswer }> {
    const submission = DetailsSubmissionSchema.parse(raw);
    // DY4.2: a key pasted into a text field never reaches storage or a model.
    const values = Object.fromEntries(
      Object.entries(submission.values).map(([key, value]) => [
        key,
        typeof value === 'string' ? scrubSecrets(value).text : value,
      ]),
    );
    const checked = checkDetails(submission.fields, values);
    if (Object.keys(checked.problems).length > 0) {
      throw new BadRequestException({
        code: 'INVALID_DETAILS',
        message: 'Some details need a fix.',
        details: { problems: checked.problems },
      });
    }
    const patch = settingsPatchFromDetails(submission.fields, checked.values);
    const saved = [
      ...Object.keys(patch).filter((key) => key !== 'socials'),
      ...Object.keys(patch.socials ?? {}),
    ];
    await withTx(this.dataSource, async (manager) => {
      const locked = await lockProject(manager, project.id);
      if (saved.length > 0) {
        await saveSiteSettings(manager, locked, patch);
      }
      // PROTOTYPE-QUALITY-PLAN PQ1.9: the store's own details (bank transfer, pickup address) are saved here too.
      const store = owner
        ? storePatchFromDetails(
            submission.fields,
            checked.values,
            parseStoreSettings(locked.storeSettings),
          )
        : null;
      if (store) {
        await manager.update(ProjectEntity, project.id, { storeSettings: store.settings });
        saved.push(...store.saved);
      }
    });
    if (submission.formId && submission.sessionId) {
      await this.messages.markFormAnswered(submission.sessionId, submission.formId, 'saved');
    }
    return {
      answer: {
        title: submission.title,
        values: submission.fields
          .filter((field) => field.key in checked.values)
          .map((field) => ({
            key: field.key,
            label: field.label,
            type: field.type,
            value: checked.values[field.key],
          })),
        saved,
      },
    };
  }

  async skip(sessionId: string, formId: string): Promise<void> {
    await this.messages.markFormAnswered(sessionId, formId, 'skipped');
  }
}
