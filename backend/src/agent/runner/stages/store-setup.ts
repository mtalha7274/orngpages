import { Injectable, Logger } from '@nestjs/common';
import type { ResolvedFeature } from '@repo/shared/app';
import { uuidv7 } from 'uuidv7';
import { AssetsService } from '../../../assets/assets.service';
import { pexelsSizedUrl } from '../../../assets/pexels-client';
import { storeShape } from '../../../apps/store/store-contract';
import type { AgentTool } from '../../../chat/tools/agent-tool.interface';
import { CodeStoreService } from '../../../code/code-store.service';
import { executeAgentTool, type ToolRunEnv } from '../../tools/ai-sdk-adapter';
import type { PlannedCatalog } from '../planner';

/** A first build sets up the store when the owner asked to sell online and the account can have it. */
export function storeWanted(features: readonly ResolvedFeature[]): boolean {
  return features.some(
    (feature) =>
      feature.feature === 'store' &&
      feature.strength === 'explicit' &&
      (feature.status === 'ready' || feature.status === 'needs_plan'),
  );
}

/**
 * BUILDER-ENHANCEMENTS EN11: a first build's store, set up by code beside the design pack, so the build model starts
 * with it in place: the store recipe (pages, product card, cart button, currency) through `add_feature`, then the
 * planner's sample catalog saved through `add_records`, each product with its own stock photo. Both run as the tools
 * do (the owner sees the steps, each is one Undo), with no model call. Payments need nothing: a new store takes cash on
 * delivery and bank transfer by default (EN15.D1). It used to be seven build-model calls, about half a store build's
 * cost (2026-11-09).
 */
@Injectable()
export class RunStoreSetup {
  private readonly logger = new Logger(RunStoreSetup.name);

  constructor(
    private readonly code: CodeStoreService,
    private readonly assets: AssetsService,
  ) {}

  /** Whether the project has a store once it's done. */
  async setUp(
    toolList: readonly AgentTool[],
    env: ToolRunEnv,
    catalog: PlannedCatalog | null,
  ): Promise<boolean> {
    const project = env.context.project;
    const tool = (name: string) => toolList.find((candidate) => candidate.name === name);
    const addFeature = tool('add_feature');
    const addRecords = tool('add_records');
    if (!addFeature || !addRecords) {
      return false;
    }
    try {
      if (!storeShape(await this.code.readFiles(project.id))) {
        const added = await executeAgentTool(
          addFeature,
          { feature: 'store', reason: 'The owner wants to sell online.' },
          `add_feature_${uuidv7()}`,
          env,
        );
        if (!added.ok) {
          this.logger.warn(`agent.store_setup.failed projectId=${project.id} step=add_feature`);
          return false;
        }
      }
      if (catalog) {
        await this.fill(addRecords, env, catalog);
      }
      return true;
    } catch (error) {
      this.logger.warn(`agent.store_setup.failed projectId=${project.id} ${String(error)}`);
      return false;
    }
  }

  /** The categories in one call, then each category's products with a different photo each. */
  private async fill(
    addRecords: AgentTool,
    env: ToolRunEnv,
    catalog: PlannedCatalog,
  ): Promise<void> {
    const categories = await executeAgentTool(
      addRecords,
      {
        collection: 'categories',
        records: catalog.categories.map((category) => ({ name: category.name })),
        sample: true,
        reason: 'Sample categories for the new shop.',
      },
      `add_records_${uuidv7()}`,
      env,
    );
    const ids = (
      categories.ok
        ? ((categories as { records?: { id: string; name: string }[] }).records ?? [])
        : []
    ).map((record) => record.id);
    const used = new Set<string>();
    for (const [index, category] of catalog.categories.entries()) {
      // eslint-disable-next-line no-await-in-loop -- two or three searches, one per category
      const found = await this.assets
        .searchStockPhotos(category.photo, 'square')
        .catch(() => ({ items: [] }));
      const photos = found.items
        .map((item) => pexelsSizedUrl(item.previewUrl, 800))
        .filter((url) => !used.has(url));
      const products = category.products.map((product, at) => {
        const photo = photos[at];
        if (photo) {
          used.add(photo);
        }
        return {
          name: product.name,
          price: product.price,
          description: product.description,
          ...(ids[index] ? { category: ids[index] } : {}),
          ...(photo ? { images: [photo] } : {}),
        };
      });
      // eslint-disable-next-line no-await-in-loop -- one Undo per category, in order
      await executeAgentTool(
        addRecords,
        {
          collection: 'products',
          records: products,
          sample: true,
          reason: `Sample ${category.name.toLowerCase()} for the new shop.`,
        },
        `add_records_${uuidv7()}`,
        env,
      );
    }
  }
}
