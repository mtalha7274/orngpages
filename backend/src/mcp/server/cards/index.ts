import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRODUCT_NAME } from '@repo/shared';

/**
 * EXTERNAL-BACKEND-PLAN EB5.2: cards an AI app shows in its chat (MCP Apps). Each is one page with its styles and
 * scripts inside: the app's sandbox allows no outside request, and the card asks for none.
 */
export const CARD_MIME_TYPE = 'text/html;profile=mcp-app';
export const BACKEND_CARD_URI = 'ui://orngpages/backend-card.html';

/** What the app needs to know to show a card: no outside address is allowed, and it draws the border. */
export const CARD_META = { ui: { prefersBorder: true, csp: {} } };

const read = (file: string) => readFileSync(join(__dirname, file), 'utf8');
/** A value inside a `<script>`: JSON, without anything that could end it. */
const literal = (value: string) => JSON.stringify(value).replaceAll('<', String.raw`<`);

function page(title: string, script: string, origin: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${read('base.css')}</style>
</head>
<body>
<main></main>
<script>
const PRODUCT = ${literal(PRODUCT_NAME)};
const ORIGIN = ${literal(origin)};
${read('base.js')}
${read(script)}
</script>
</body>
</html>
`;
}

const made = new Map<string, string>();

/** The card `get_backend` shows. `origin`: our own address, the only one its buttons open. */
export function backendCard(origin: string): string {
  let html = made.get(origin);
  if (!html) {
    html = page('Backend', 'backend.js', origin);
    made.set(origin, html);
  }
  return html;
}
