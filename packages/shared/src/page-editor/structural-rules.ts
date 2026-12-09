import { SECTION_TYPES, getSectionDefinition, type Section, type SectionType } from '../sections';

export interface StructuralViolation {
  code: 'MIN_COUNT' | 'MAX_COUNT' | 'BAD_POSITION' | 'BAD_ORDER';
  message: string;
  sectionId?: string;
}

const POSITION_RANK = { first: 0, any: 1, last: 2 } as const;

/**
 * Enforces §5.1's structural rules (B5.8.2): per-type min/max counts, and that `first`-positioned sections
 * (announcement-bar, navbar) precede `any` sections, which precede `last`-positioned ones (footer) —
 * `first` types additionally keep their relative order (announcement-bar before navbar) via their
 * declaration order in `SECTION_TYPES`.
 */
export function validateStructure(
  sections: readonly Pick<Section, 'id' | 'type'>[],
): StructuralViolation[] {
  const violations: StructuralViolation[] = [];

  const counts = new Map<SectionType, number>();
  for (const section of sections) {
    counts.set(section.type, (counts.get(section.type) ?? 0) + 1);
  }
  for (const type of SECTION_TYPES) {
    const definition = getSectionDefinition(type);
    const count = counts.get(type) ?? 0;
    if (count < definition.minPerPage) {
      violations.push({
        code: 'MIN_COUNT',
        message: `Needs at least ${definition.minPerPage} ${definition.label}`,
      });
    }
    if (definition.maxPerPage !== null && count > definition.maxPerPage) {
      violations.push({
        code: 'MAX_COUNT',
        message: `Can have at most ${definition.maxPerPage} ${definition.label}`,
      });
    }
  }

  let phaseRank = 0;
  let lastFirstTypeIndex = -1;
  for (const section of sections) {
    const definition = getSectionDefinition(section.type);
    const rank = POSITION_RANK[definition.position];
    if (rank < phaseRank) {
      violations.push({
        code: 'BAD_POSITION',
        message: `${definition.label} must come earlier on the page`,
        sectionId: section.id,
      });
      continue;
    }
    if (rank === 0) {
      const typeIndex = SECTION_TYPES.indexOf(section.type);
      if (typeIndex < lastFirstTypeIndex) {
        violations.push({
          code: 'BAD_ORDER',
          message: `${definition.label} is out of order`,
          sectionId: section.id,
        });
      } else {
        lastFirstTypeIndex = typeIndex;
      }
    }
    phaseRank = rank;
  }

  return violations;
}
