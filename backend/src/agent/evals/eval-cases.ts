import type { DataSource } from 'typeorm';
import { anonymize } from './anonymize';

interface RunRow {
  id: string;
  lane: string | null;
  /** A question is billed `ask`: since the chat lanes merged it's how a question shows (its lane is `quick`). */
  creditAction: string | null;
  laneSource: string | null;
  outcome: string | null;
  corrected: boolean;
  requestItems: { title: string; lane: string; status: string }[] | null;
  error: { code?: string } | null;
  text: string | null;
  nextText: string | null;
  businessName: string | null;
  projectName: string | null;
  ownerName: string | null;
  emailName: string | null;
}

const TEXT_OF = (alias: string) =>
  `(SELECT string_agg(p->>'text', ' ') FROM jsonb_array_elements(${alias}.parts) p WHERE p->>'type' = 'text')`;

/** The owner's words with the names we know about this account swapped out. */
const clean = (row: RunRow, text: string | null) =>
  text
    ? anonymize(text, {
        names: [
          row.businessName,
          row.projectName,
          row.ownerName,
          ...(row.ownerName ?? '').split(/\s+/),
          row.emailName,
        ],
      })
    : null;

/**
 * CHAT-BUILDER-PLAN Y1.5–Y1.6: the last `days` of runs worth turning into test cases, with the owners' words
 * anonymized: failed, cut-off, partly done and corrected runs (with the owner's next message, the correction), and
 * recent messages with the lane they got, as draft routing-set entries. Read-only. Our team's own runs ("Open as
 * user") are left out.
 */
export async function findEvalCases(dataSource: DataSource, days: number) {
  const rows: RunRow[] = await dataSource.query(
    `SELECT r.id, r.lane, r."creditAction", r."laneSource", r.outcome, r."correctedAt" IS NOT NULL AS corrected, r."requestItems", r.error,
            ${TEXT_OF('m')} AS text,
            (SELECT ${TEXT_OF('n')} FROM agent_messages n
              WHERE n."sessionId" = r."sessionId" AND n.role = 'user' AND n."createdAt" > m."createdAt"
              ORDER BY n."createdAt" LIMIT 1) AS "nextText",
            p."siteSettings"->>'businessName' AS "businessName", p.name AS "projectName",
            u.name AS "ownerName", split_part(u.email, '@', 1) AS "emailName"
       FROM agent_runs r
       JOIN agent_messages m ON m.id::text = r."triggerMessageId" AND m.role = 'user'
       JOIN users u ON u.id = r."userId"
       LEFT JOIN projects p ON p.id = r."projectId"
      WHERE r."queuedAt" >= now() - ($1 || ' days')::interval
        AND r."impersonationId" IS NULL
      ORDER BY r."queuedAt" DESC
      LIMIT 500`,
    [days],
  );

  const review = rows
    .filter(
      (row) => row.corrected || ['failed', 'cut_off', 'partly_done'].includes(row.outcome ?? ''),
    )
    .map((row) => ({
      runId: row.id,
      lane: row.lane,
      outcome: row.outcome,
      corrected: row.corrected,
      error: row.error?.code ?? null,
      requests: (row.requestItems ?? []).map((item) => ({
        title: clean(row, item.title),
        lane: item.lane,
        status: item.status,
      })),
      message: clean(row, row.text),
      nextMessage: row.corrected ? clean(row, row.nextText) : null,
    }));
  const seen = new Set<string>();
  const routing = rows
    // A new project's first message (the retired intake lane, now a `default` build) isn't a routing decision.
    .filter((row) => row.text && row.lane && row.lane !== 'intake' && row.laneSource !== 'default')
    .map((row) => ({
      text: clean(row, row.text)!.trim(),
      lane: row.lane === 'quick' && row.creditAction === 'ask' ? 'ask' : row.lane,
      requests: Math.max(row.requestItems?.length ?? 1, 1),
      source: 'production',
      needsReview: true,
    }))
    .filter((item) => item.text.length > 0 && !seen.has(item.text) && seen.add(item.text))
    .slice(0, 150);

  return { review, routing };
}
