import type { ChatCard } from '@repo/shared/agent';
import { SearchStockPhotosInputSchema, type SearchStockPhotosInput } from '@repo/shared/tools';
import { Injectable } from '@nestjs/common';
import { AssetsService } from '../../assets/assets.service';
import { pexelsSizedUrl } from '../../assets/pexels-client';
import { AgentTool } from './agent-tool.decorator';
import type { AgentTool as IAgentTool, ToolContext, ToolResult } from './agent-tool.interface';

/** B9.3.4: Pexels search, 8 results unless asked for up to 24 (PLAN-MODE-PLAN PM9), shown to the owner as a `stock_photos` card. The agent links the
 * photos directly (SITE-IMAGES-PLAN J2.1): `wideUrl` for full-width and background images, `url` for the rest. */
@Injectable()
@AgentTool()
export class SearchStockPhotosTool implements IAgentTool<SearchStockPhotosInput> {
  readonly name = 'search_stock_photos';
  readonly description =
    "Search stock photos (Pexels) to use on the site. Put a result straight into an <img src>: `wideUrl` (1600 px) for a hero, background or full-width image, `url` (800 px) for cards, galleries and side images. Use each result's `alt` as a starting point for the image's alt text. The site credits Pexels automatically. Adding many products or items, ask for one photo each with `count` (up to 24 a search; search again with other words for more), so no two share a photo. Set showOwner only when the owner asked to choose a photo themselves; your own searches for the site stay silent.";
  readonly input = SearchStockPhotosInputSchema;
  readonly kind = 'read';
  readonly untrustedFields = ['photos.*.alt', 'photos.*.photographer'] as const;

  constructor(private readonly assets: AssetsService) {}

  label(): string {
    return 'Finding some photos…';
  }

  async execute(_ctx: ToolContext, input: SearchStockPhotosInput): Promise<ToolResult> {
    const result = await this.assets.searchStockPhotos(input.query, input.orientation);
    const top = result.items.slice(0, input.count ?? 8);
    return {
      ok: true,
      degraded: result.degraded,
      shownToOwner: input.showOwner === true,
      photos: top.map((photo) => ({
        stockPhotoId: photo.id,
        alt: photo.alt,
        url: pexelsSizedUrl(photo.previewUrl, 800),
        wideUrl: pexelsSizedUrl(photo.previewUrl, 1600),
        orientation:
          photo.width > photo.height * 1.15
            ? 'landscape'
            : photo.height > photo.width * 1.15
              ? 'portrait'
              : 'square',
        photographer: photo.photographer,
      })),
    };
  }

  toCard(result: ToolResult): ChatCard | null {
    // CP3.5: the AI's own searches stay silent; the grid is for an owner choosing a photo.
    if (!result.ok || result.shownToOwner !== true) {
      return null;
    }
    const photos = result.photos as {
      stockPhotoId: string;
      url: string;
      photographer: string;
    }[];
    return {
      kind: 'stock_photos',
      photos: photos.map((photo) => ({
        id: photo.stockPhotoId,
        url: photo.url,
        photographer: photo.photographer,
      })),
    };
  }
}
