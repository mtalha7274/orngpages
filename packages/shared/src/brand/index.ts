/** The product's name, everywhere it's shown (logo, titles, emails). The AI assistant itself has no name: the
 * chat shows the model instead. Renaming the product is a change to this one line. */
export const PRODUCT_NAME = 'OrngPages';

/** ORNGBOT-PLAN: the chat assistant's product name, everywhere it's shown. Like `PRODUCT_NAME`, a one-line rename. */
export const ASSISTANT_PRODUCT_NAME = 'OrngBot';

/** The builder's public source code (OPEN-SOURCE-PLAN): Apache 2.0, anyone can run it on their own server. */
export const SOURCE_REPO = 'mtalha7274/orngpages';
export const SOURCE_REPO_URL = `https://github.com/${SOURCE_REPO}`;

/** A model id as owners see it in the chat: `grok-4-1-fast-reasoning` → `Grok 4.1 Fast · reasoning`. */
export function modelLabel(modelId: string): string {
  const id = modelId.replace(/^[\w-]+\//, '');
  const mode = /-(non-reasoning|reasoning)$/.exec(id)?.[1];
  const words: string[] = [];
  for (const token of (mode ? id.slice(0, -mode.length - 1) : id).split('-')) {
    const previous = words.at(-1);
    if (/^\d+$/.test(token) && previous && /^\d+(\.\d+)*$/.test(previous)) {
      words[words.length - 1] = `${previous}.${token}`;
    } else {
      words.push(/^\d/.test(token) ? token : token.charAt(0).toUpperCase() + token.slice(1));
    }
  }
  return mode ? `${words.join(' ')} · ${mode.replace('-', ' ')}` : words.join(' ');
}
