import {
  BUTTON_STYLES,
  DENSITIES,
  FONT_IDS,
  RETIRED_FONTS,
  MAX_FILE_BYTES,
  MAX_SITE_PAGES,
  THEME_RADII,
  TEMPLATE_MAX_BYTES,
  TEMPLATE_MAX_FILES,
} from '@repo/shared';
import { kitReferenceText } from '../code/kit-reference';

/**
 * docs/TEMPLATES-PLAN.md: the text the admin dashboard's "AI prompt" button copies. It describes only the package
 * format a template upload must have (the operator writes the design idea above it before pasting), so an outside AI can build a
 * template that passes `checkTemplatePackage` on the first upload. Built from the live limits, theme options and
 * kit reference, so it never drifts from what the upload checks.
 */
export function templateAuthoringPrompt(): string {
  return `Above this message I've described a website template I want for a small local business: the kind of business and the design. Build exactly that as a finished, polished multi-section website in the format below, and give it to me as one .zip file. Where my description doesn't decide something, choose what suits that business best. If there is no description above, ask me for one before building anything.

# What the template is

A small React + TypeScript website that our site builder renders to static HTML. Business owners pick it from a gallery, type in their business name, and then edit it. So it must look finished with realistic sample content for that kind of business, and every fact only the real owner knows must be marked as a sample (see "Sample content").

# The zip

The zip holds exactly these files (all UTF-8 text, nothing else: no images, no package.json, no index.html, no node_modules):

\`\`\`
template.json            about the template (below)
site.json                the site's pages
theme.json               colours, fonts and shapes
src/Layout.tsx           header and footer around every page
src/pages/Home.tsx       one file per page, listing its sections in order
src/sections/Hero.tsx    one file per section (Hero, Services, About, Reviews, Faq, Contact, …)
src/styles.css           all of the template's own CSS
src/components/*.tsx     optional shared pieces; src/data/*.ts optional data
\`\`\`

File and folder names use only letters, digits, "-" and "_". Section and page files are PascalCase (\`src/sections/PriceList.tsx\`). At most ${TEMPLATE_MAX_FILES} files, ${MAX_FILE_BYTES / 1000} KB per file and ${TEMPLATE_MAX_BYTES / 1_000_000} MB in all. The files may sit at the top of the zip or inside one folder.

## template.json

\`\`\`json
{
  "slug": "pool-care",
  "name": "Clearwater",
  "category": "Pool cleaning",
  "description": "For pool cleaning and maintenance companies. Shows monthly cleaning plans with prices, repair services, how it works, reviews, FAQs and a free-quote form.",
  "sampleBusinessName": "Bluewave Pool Care"
}
\`\`\`

- \`slug\`: lowercase letters, digits and dashes, unique (uploading the same slug again replaces that template).
- \`name\`: the template's own short name in the gallery (one or two words), not the business name.
- \`category\`: the trade it's for, 1–3 words ("Hair salon", "Plumbing").
- \`description\`: up to 240 characters: who it's for and what's on it, as in the example.
- \`sampleBusinessName\`: the made-up business the template shows. It must equal \`name\` in site.json.

## site.json

\`\`\`json
{
  "name": "Bluewave Pool Care",
  "locale": "en",
  "pages": [
    { "path": "/", "file": "src/pages/Home.tsx", "title": "Bluewave Pool Care | Weekly pool cleaning and repairs", "description": "Weekly pool cleaning, chemical balancing and repairs from a friendly local team.", "inNav": true, "navLabel": "Home" }
  ]
}
\`\`\`

- 1 to ${MAX_SITE_PAGES} pages; one must have \`"path": "/"\`. Paths are lowercase slugs (\`/prices\`, \`/our-work\`). Each page file default-exports its page component.
- \`title\` up to 120 characters, \`description\` up to 300, \`navLabel\` up to 40. Put the sample business name in titles where it reads naturally; it's swapped for the owner's.
- Most templates are one long home page; add a second page only when the trade needs it (a menu, a price list, a project gallery).

## theme.json

\`\`\`json
{
  "colors": { "primary": "#0a6b8a", "primaryForeground": "#ffffff", "secondary": "#0b4f6c", "accent": "#ffb703", "background": "#ffffff", "surface": "#eef8fb", "foreground": "#0b2233", "muted": "#4a5d6b", "border": "#d3e7ee" },
  "fonts": { "heading": "outfit", "body": "dm-sans" },
  "radius": "lg",
  "density": "comfortable",
  "buttonStyle": "pill"
}
\`\`\`

- Colours are 6-digit hex. Text must be readable (WCAG AA, contrast at least 4.5): foreground and muted on both background and surface, primary on background, and primaryForeground on primary.
- \`fonts.heading\` and \`fonts.body\` are each one of: ${FONT_IDS.filter((font) => !RETIRED_FONTS.has(font)).join(', ')}. No other fonts (no @import or @font-face).
- \`radius\`: ${THEME_RADII.join(' | ')}. \`density\`: ${DENSITIES.join(' | ')}. \`buttonStyle\`: ${BUTTON_STYLES.join(' | ')}.
- In CSS, use the theme through these variables so owners can recolour the site: \`--c-primary\`, \`--c-primary-fg\`, \`--c-secondary\`, \`--c-accent\`, \`--c-bg\`, \`--c-surface\`, \`--c-fg\`, \`--c-muted\`, \`--c-border\`, \`--font-heading\`, \`--font-body\`. Every \`var(--x)\` you use must be one of these or defined in your CSS.

# Code rules

- Imports: only \`react\`, \`@orngpages/site-kit\` and the template's own files (relative paths like \`../sections/Hero\`). No other packages, no CSS frameworks, no Tailwind.
- Pages are rendered once to static HTML with no JavaScript in the browser: no useState, useEffect, event handlers, fetch, timers, <script>, <iframe>, dangerouslySetInnerHTML or window/document. Menus, accordions and tabs must work without JavaScript (\`<details>\`/\`<summary>\`, anchor links, CSS only).
- Plain \`<a href="/#s-contact">\` links are fine.
- \`src/Layout.tsx\` default-exports \`Layout({ children }: { children: ReactNode })\` with the header (with a mobile menu), \`<main>{children}</main>\` and the footer. Show the business name with \`const { name, year } = useSite();\`. Never type the sample business name in any .tsx file: it must come from \`useSite()\`, so the owner's name replaces it everywhere.
- Each section file default-exports one component whose root element has \`data-section-id\` equal to the file name in kebab case (\`src/sections/PriceList.tsx\` → \`data-section-id="price-list"\`) and \`id="s-<that id>"\` for anchor links. The header and footer roots in the Layout have \`data-section-id="header"\` and \`data-section-id="footer"\`.
- All CSS goes in \`src/styles.css\`. It must look right from 360px phones to wide desktops, with no sideways scrolling on phones.
- At least one page (normally the home page's contact section) has the kit's \`<LeadForm formKey="contact" />\`: it's how owners get enquiries. Put its heading and text outside it.

## The kit (@orngpages/site-kit), exactly as it's used

${kitReferenceText()}

The kit also gives these ready-styled class names you may use: \`section\`, \`container\`, \`container-narrow\`, \`stack\`, \`cluster\`, \`grid\`, \`split\`, \`btn\`, \`btn-lg\`, \`btn-secondary\`, \`eyebrow\`, \`lead\`, \`muted\`, \`plain-list\`, \`icon\`, \`sr-only\`. Other kit classes (\`hero\`, \`navbar\`, \`card\`, \`footer\`, …) come with built-in styles too; to avoid surprises, give your own elements distinctive class names and style them in styles.css.

# Images

Only Pexels photos, linked directly: \`https://images.pexels.com/photos/<id>/pexels-photo-<id>.jpeg?auto=compress&cs=tinysrgb&w=1600\` (use w=800 for smaller images). Use real Pexels photo ids that exist and fit the trade. Every \`<img>\` has a descriptive \`alt\`. No other image hosts, no data: URLs, no SVG files; inline \`<svg>\` decorations are fine.

# Sample content

- Write realistic, specific copy for the trade: services, short descriptions, how it works, reviews, FAQs, opening hours, a call to action. No lorem ipsum.
- Mark everything only the real owner can know with a \`data-placeholder\` attribute on its element: prices, phone, email, address, service area, hours, years in business, reviews and reviewer names, ratings, team names, certifications. Example: \`<p data-placeholder>Mon–Fri 7am–6pm</p>\`. The builder shows owners a list of these to replace.
- Never claim awards, licences or certifications as facts without \`data-placeholder\`.

# Before you send it

Check that: template.json and site.json agree on the business name; every section's \`data-section-id\` matches its file name; the business name appears in no .tsx file; every import resolves; there is a LeadForm; every image is a Pexels URL with alt text; the theme colours pass contrast. Then zip the files and give me the zip.`;
}
