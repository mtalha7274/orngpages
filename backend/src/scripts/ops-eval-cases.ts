import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findEvalCases } from '../agent/evals/eval-cases';
import { createDataSource } from '../database/data-source';

/**
 * `pnpm ops:eval-cases [days]` (CHAT-BUILDER-PLAN Y1.5–Y1.6): the week's runs worth turning into test cases, with
 * the owners' words anonymized. Read-only; writes two drafts into `backend/.evals/cases-<date>/` (git-ignored):
 * - `review.json`: failed, cut-off, partly done and corrected runs, with the owner's message and the next one (the
 *   correction). Real ones become scripted scenarios in `src/chat/evals/scenarios/` (free) and paid `ai:eval` cases.
 * - `routing-draft.json`: recent owner messages with the lane they got, for `src/agent/evals/routing-set.json`
 *   (Y1.6). The lane is what the router picked, not the truth: check every label.
 * The anonymizer can't find every name in free text. Read each case before it goes into git.
 */
async function main(): Promise<void> {
  const days = Number.parseInt(process.argv[2] ?? '7', 10) || 7;
  const dataSource = createDataSource();
  await dataSource.initialize();
  try {
    const { review, routing } = await findEvalCases(dataSource, days);
    const dir = join(
      __dirname,
      '..',
      '..',
      '.evals',
      `cases-${new Date().toISOString().slice(0, 10)}`,
    );
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'review.json'), `${JSON.stringify(review, null, 2)}\n`);
    writeFileSync(join(dir, 'routing-draft.json'), `${JSON.stringify(routing, null, 2)}\n`);
    console.log(
      `Last ${days} days: ${review.length} runs to review, ${routing.length} messages for the routing set.\n` +
        `Written to ${dir}. Names in free text may remain: read each case before it goes into git.`,
    );
  } finally {
    await dataSource.destroy();
  }
}

main().catch((error: unknown) => {
  console.error('Eval cases failed', error);
  process.exitCode = 1;
});
