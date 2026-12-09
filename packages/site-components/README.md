# @repo/site-components

The section library that renders every customer site, in the dashboard's live preview and as static HTML at publish time (FRONTEND-PLAN F3).

## Hard constraints

Review every change against these. They keep preview and published output identical, fast and safe.

1. **No Tailwind, shadcn or dashboard imports.** Styling comes only from `src/styles/*.css`, driven by theme CSS variables.
2. **SSR-safe rendering.** Components never touch `window`, `document` or `localStorage` while rendering. Browser-only behavior lives in `src/runtime` (a tiny vanilla script).
3. **All content is in the static markup.** Nothing visible may depend on `useEffect` or client state, because published pages are rendered with `renderToStaticMarkup` and never hydrated.
4. **No `dangerouslySetInnerHTML` with user content.** Owner text is rendered as React text or through `SafeMarkdown`. The only exceptions are the theme `<style>` (built from validated hex colors and registry fonts) and generated runtime/JSON-LD code, each marked with a lint-disable comment explaining why.

## Layout

| Path | What |
|---|---|
| `src/theme` | Theme → CSS variables, font registry, `<ThemeStyle>` |
| `src/styles` | `site.css` (entry) and its partials; `site-css.generated.ts` is the minified bundle for the server renderer |
| `src/primitives` | Container, headings, links, images, icons |
| `src/sections` | One component per section type and variant |
| `src/server` | `renderSiteToHtml()` used by the publishing worker |
| `src/runtime` | Progressive-enhancement script inlined into published pages |

## Scripts

- `pnpm build`: regenerates `src/styles/site-css.generated.ts`, builds with tsdown and writes `dist/site.css`
- `pnpm build:assets`: only regenerates the CSS bundle (a test fails if the committed file is stale)
- `pnpm test`: Vitest (jsdom)
