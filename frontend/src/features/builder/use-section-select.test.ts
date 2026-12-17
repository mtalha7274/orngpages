import type { EditableElement } from '@repo/shared';
import { LogRefSchema, type LogRef } from '@repo/shared/mcp';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { addLogRefs, logRefFor, useSectionSelect } from './use-section-select';

const VERSION = '0193f1c2-0000-7000-8000-000000000001';

const heading: EditableElement = {
  sectionId: 'hero',
  sectionLabel: 'Hero',
  kind: 'text',
  tag: 'h1',
  text: 'Clean pools, every week',
  textOccurrence: 0,
  label: 'Heading: “Clean pools”',
  source: 'src/components/Hero.tsx:12:7',
};

describe("a pick in the preview as a message's reference (YOUR-AI-PLAN YA1.1, YA3.4)", () => {
  it('carries the page, where its code is, its text and the version the preview showed', () => {
    const ref = logRefFor(heading, '/pricing', VERSION);
    expect(ref).toEqual({
      type: 'element',
      pagePath: '/pricing',
      sectionId: 'hero',
      label: 'Heading: “Clean pools”',
      kind: 'text',
      tag: 'h1',
      source: 'src/components/Hero.tsx:12:7',
      text: 'Clean pools, every week',
      versionId: VERSION,
    });
    expect(LogRefSchema.safeParse(ref).success).toBe(true);
  });

  it('names a whole section as a section, and cuts long text to what the message takes', () => {
    const section = logRefFor(
      { ...heading, kind: 'section', label: undefined, source: undefined },
      '/',
      null,
    );
    expect(section).toEqual({
      type: 'section',
      pagePath: '/',
      sectionId: 'hero',
      label: 'Hero section',
      versionId: null,
    });
    const long = logRefFor({ ...heading, text: 'x'.repeat(2_000) }, '/', null);
    expect(LogRefSchema.safeParse(long).success).toBe(true);
  });

  it('keeps one of each and at most ten', () => {
    const refs: LogRef[] = Array.from({ length: 9 }, (_, index) =>
      logRefFor({ ...heading, iteration: index }, '/', null),
    );
    const again = addLogRefs(refs, [refs[0]!]);
    expect(again).toHaveLength(9);
    const full = addLogRefs(refs, [
      logRefFor({ ...heading, iteration: 20 }, '/', null),
      logRefFor({ ...heading, iteration: 21 }, '/', null),
    ]);
    expect(full).toHaveLength(10);
  });

  it('joins the message only on "Ask AI", not on the pick itself (2026-12-17)', () => {
    const { result } = renderHook(() => useSectionSelect());
    act(() => result.current.selectElement(heading, null, false, VERSION));
    expect(result.current.logRefs).toEqual([]);
    act(() => result.current.focusComposer());
    expect(result.current.logRefs).toEqual([logRefFor(heading, '/', VERSION)]);
    // A pick closed without asking leaves the message as it was.
    act(() => result.current.selectElement({ ...heading, sectionId: 'faq' }, null, false, VERSION));
    act(() => result.current.clearSelection());
    act(() => result.current.focusComposer());
    expect(result.current.logRefs).toHaveLength(1);
  });
});
