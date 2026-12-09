import { describe, expect, it } from 'vitest';
import { regionAt, scopeOf, sectionAt } from './preview-regions';

/** An app screen as the dating app writes it: no `data-section-id` anywhere. */
const APP = `
<div id="orngpages-app"><div class="site">
  <a class="skip-link" href="#main">Skip</a>
  <main id="main">
    <header class="app-header" data-orngpages-src="src/components/AppHeader.tsx:14:5">
      <a class="tab" data-orngpages-src="src/components/AppHeader.tsx:20:13" href="/browse">Browse</a>
    </header>
    <div class="app-shell" data-orngpages-src="src/pages/Matches.tsx:27:7">
      <h1 data-orngpages-src="src/pages/Matches.tsx:28:9">Matches</h1>
      <section data-section-id="tips"><p>Be kind</p></section>
    </div>
  </main>
</div></div>
<div id="orngpages-select-overlay"></div>`;

const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;

describe('preview regions (CLEAN-APPS-PLAN CL5)', () => {
  it('scopes a tap on an app screen to the block of the page around it', () => {
    document.body.innerHTML = APP;
    expect(sectionAt($('.tab'))).toBe($('.app-header'));
    expect(sectionAt($('h1'))).toBe($('.app-shell'));
    expect(regionAt($('main'))).toBeNull();
  });

  it('keeps a section the code marks', () => {
    document.body.innerHTML = APP;
    expect(sectionAt($('section p'))).toBe($('[data-section-id="tips"]'));
  });

  it('steps past wrappers that hold nothing else', () => {
    document.body.innerHTML =
      '<div id="orngpages-app"><main><div class="page"><h1>Chat</h1><ul><li>Hi</li></ul></div></main></div>';
    expect(sectionAt($('li'))).toBe($('ul'));
    expect(sectionAt($('h1'))).toBe($('h1'));
  });

  it('names a region after the file that wrote it', () => {
    document.body.innerHTML = APP;
    expect(scopeOf($('.app-header'))).toEqual({ id: 'region:app-header', label: 'App header' });
    expect(scopeOf($('.app-shell'))).toEqual({ id: 'region:matches', label: 'Matches page' });
    expect(scopeOf($('[data-section-id="tips"]'))).toEqual({ id: 'tips', label: 'Tips' });
  });
});
