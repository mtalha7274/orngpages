import {
  type AppDefinition,
  type AppDemoData,
  type AppRenderData,
  evaluateRule,
  loadRule,
  MAX_RENDER_RECORDS,
  type PublicRecord,
  type RecordPageRef,
  recordPagePath,
  relationsOf,
  ruleSource,
  slugFieldsOf,
  toPublicRecord,
} from '@repo/shared/app';
import { Injectable } from '@nestjs/common';
import { IsNull } from 'typeorm';
import type { AppEnv } from '../database/entities';
import { AppDbService, type AppScope } from './app-db.service';
import { demoMember } from './seed/demo-member';

export interface AppRenderInput {
  data: AppRenderData;
  recordPages: Record<string, RecordPageRef>;
}

/**
 * DYNAMIC-SITES-PLAN §5.4, DY2.2: a site's data as its pages see it while prerendering (publish, the preview, the data
 * refresh). Each collection's records in its order, filtered by its list rule for a visitor, private fields stripped;
 * record pages for the records its view rule shows. Runs on the app role (RLS), like every app-table read.
 */
@Injectable()
export class AppDataService {
  constructor(private readonly db: AppDbService) {}

  async renderInput(
    projectId: string,
    definition: AppDefinition | null,
    env: AppEnv = 'live',
    now = new Date(),
  ): Promise<AppRenderInput | undefined> {
    const schema = definition?.schema;
    if (!schema) {
      return undefined;
    }
    const visitor = { isOwner: false, now };
    return this.db.withDataScope(projectId, env, async (scope) => {
      const collections: Record<string, PublicRecord[]> = {};
      const recordPages: Record<string, RecordPageRef> = {};
      for (const [name, collection] of Object.entries(schema.collections)) {
        if (collection.kind === 'user-data') {
          collections[name] = [];
          continue;
        }
        // One query per collection, in order; a site has a handful.
        // eslint-disable-next-line no-await-in-loop
        const rows = await scope.records.find({
          where: { ...scope.where, collection: name, deletedAt: IsNull() },
          order:
            collection.order === 'newest'
              ? { createdAt: 'DESC' }
              : collection.order === 'oldest'
                ? { createdAt: 'ASC' }
                : { position: 'ASC', createdAt: 'ASC' },
          take: MAX_RENDER_RECORDS,
        });
        const list = loadRule(ruleSource(collection, 'list', schema), 'list', collection);
        const view = loadRule(ruleSource(collection, 'view', schema), 'view', collection);
        collections[name] = rows
          .filter((row) => evaluateRule(list, collection, row, visitor))
          .map((row) => toPublicRecord(collection, row));
        if (collection.pages) {
          for (const row of rows) {
            if (!evaluateRule(view, collection, row, visitor)) {
              continue;
            }
            const record = toPublicRecord(collection, row);
            const path = recordPagePath(collection.pages.path, record, collection);
            if (path && !recordPages[path]) {
              recordPages[path] = { pattern: collection.pages.path, collection: name, record };
            }
          }
        }
      }
      return {
        data: {
          currency: definition.settings.currency,
          collections,
          relations: relationsOf(schema),
          slugFields: slugFieldsOf(schema),
        },
        recordPages,
      };
    });
  }

  /**
   * BUILDER-ENHANCEMENTS K4: what a demo publish carries, for an app still on sample data. The owner's content from live
   * (where its samples are, marked Sample), people's sample data from the preview (it never goes live), and the demo
   * member every visitor is signed in as. Hidden fields stay out; nothing here is a real person's.
   */
  async demoData(
    projectId: string,
    definition: AppDefinition | null,
  ): Promise<AppDemoData | undefined> {
    const schema = definition?.schema;
    if (!schema) {
      return undefined;
    }
    const names = (kind: 'content' | 'user-data') =>
      Object.entries(schema.collections)
        .filter(([, collection]) => (kind === 'content') === (collection.kind !== 'user-data'))
        .map(([name]) => name);
    const read = async (scope: AppScope, list: string[]) => {
      const out: AppDemoData['collections'] = {};
      for (const name of list) {
        const collection = schema.collections[name]!;
        // One query per collection, in order; a site has a handful.
        // eslint-disable-next-line no-await-in-loop
        const rows = await scope.records.find({
          where: { ...scope.where, collection: name, deletedAt: IsNull() },
          order: { position: 'ASC', createdAt: 'ASC' },
          take: MAX_RENDER_RECORDS,
        });
        out[name] = rows.map((row) => {
          const record: { id: string } & Record<string, unknown> = {
            id: row.id,
            createdAt: row.createdAt.toISOString(),
            updatedAt: row.updatedAt.toISOString(),
            createdBy: row.createdBy ?? null,
          };
          for (const [field, spec] of Object.entries(collection.fields)) {
            if (spec.hidden) continue;
            record[field] = spec.type === 'stock' ? row.stock : (row.data[field] ?? null);
          }
          return record;
        });
      }
      return out;
    };
    const content = await this.db.withDataScope(projectId, 'live', (scope) =>
      read(scope, names('content')),
    );
    const people = await this.db.withDataScope(projectId, 'preview', async (scope) => ({
      collections: await read(scope, names('user-data')),
      member: await demoMember(scope),
    }));
    const role = definition.auth?.defaultRole ?? 'member';
    return {
      user: people.member
        ? { id: people.member.id, email: people.member.email, role, name: people.member.name }
        : null,
      collections: { ...content, ...people.collections },
    };
  }
}
