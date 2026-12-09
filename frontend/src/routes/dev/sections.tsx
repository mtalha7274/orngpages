import { SECTION_TYPES, type SectionType } from '@repo/shared';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { FIXTURE_KINDS, type FixtureKind } from '@repo/site-components/fixtures';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { GALLERY_VIEWPORTS, galleryUrl } from '@/gallery/gallery-params';

const selectClass = 'ml-2 rounded-md border border-input bg-background px-2 py-1 text-sm';

/** Dev-only: every section type × variant from fixtures, with theme, fixture and viewport controls (F3.8.1). */
export function Component() {
  const [preset, setPreset] = useState(THEME_PRESETS[0]!.id);
  const [kind, setKind] = useState<FixtureKind>('typical');
  const [type, setType] = useState<SectionType | 'all'>('all');
  const [width, setWidth] = useState<number>(1280);

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b px-4 py-3">
        <h1 className="text-base font-semibold">Section gallery</h1>
        <label className="text-sm">
          Theme
          <select
            className={selectClass}
            value={preset}
            onChange={(event) => setPreset(event.target.value)}
          >
            {THEME_PRESETS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Content
          <select
            className={selectClass}
            value={kind}
            onChange={(event) => setKind(event.target.value as FixtureKind)}
          >
            {FIXTURE_KINDS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Section
          <select
            className={selectClass}
            value={type}
            onChange={(event) => setType(event.target.value as SectionType | 'all')}
          >
            <option value="all">All sections</option>
            {SECTION_TYPES.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="flex gap-1">
          <legend className="sr-only">Viewport width</legend>
          {GALLERY_VIEWPORTS.map((option) => (
            <Button
              key={option}
              type="button"
              size="sm"
              variant={width === option ? 'default' : 'outline'}
              aria-pressed={width === option}
              onClick={() => setWidth(option)}
            >
              {option}px
            </Button>
          ))}
        </fieldset>
      </header>
      <div className="min-h-0 flex-1 overflow-auto bg-muted p-4">
        {/* Same-origin dev page that needs its scripts; a sandbox would add nothing here. */}
        {/* oxlint-disable-next-line react/iframe-missing-sandbox */}
        <iframe
          title="Section gallery preview"
          src={galleryUrl({ preset, kind, type, labels: true })}
          style={{ width }}
          className="mx-auto block h-full min-h-[80vh] rounded-lg border bg-white shadow-elevated"
        />
      </div>
    </div>
  );
}
