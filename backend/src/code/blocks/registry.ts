import { HARVESTED_BLOCKS } from './harvest';
import { SECTION_BLOCKS } from './sections';
import type { Block } from './types';

/** PROTOTYPE-QUALITY-PLAN PQ5.2: every block. Adding a block is adding it to one of these lists. */
export const BLOCKS: readonly Block[] = [...HARVESTED_BLOCKS, ...SECTION_BLOCKS];

export function blockById(id: string): Block | null {
  return BLOCKS.find((block) => block.id === id) ?? null;
}
