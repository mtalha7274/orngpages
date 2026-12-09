import { z } from 'zod';
import { defineSection } from '../define';
import { ImageRefSchema, shortText } from '../primitives';

export const GalleryContentSchema = z.object({
  heading: shortText(80).optional(),
  images: z
    .array(z.object({ image: ImageRefSchema, caption: shortText(120).optional() }))
    .min(1)
    .max(24),
});
export type GalleryContent = z.infer<typeof GalleryContentSchema>;

export const gallerySection = defineSection({
  type: 'gallery',
  label: 'Gallery',
  aiDescription: 'Photos of the work, the place or the team.',
  variants: {
    grid: { label: 'Grid', aiDescription: 'Even rows of photos. Works with any number.' },
    masonry: { label: 'Masonry', aiDescription: 'Photos of different heights, like a collage.' },
    carousel: {
      label: 'Carousel',
      aiDescription: 'One row you swipe or scroll through. Good for before/after sets.',
    },
    mosaic: {
      label: 'Mosaic',
      aiDescription:
        'A bento-style mosaic: the first photo large, the rest in tiles of mixed widths. Best with 5+ photos.',
    },
  },
  defaultVariant: 'grid',
  schema: GalleryContentSchema,
  minPerPage: 0,
  maxPerPage: null,
  position: 'any',
});
