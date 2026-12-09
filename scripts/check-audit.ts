/**
 * The dependency check in the deploy (SECURITY-FIXES-PLAN SF5.4). Run with:
 *   node --experimental-strip-types scripts/check-audit.ts          live components: `pnpm audit --prod`
 *   node --experimental-strip-types scripts/check-audit.ts --all    development tools too, warnings only
 *
 * It fails only on a high or critical advisory in a live component that has a fix, so a fresh advisory with no
 * fix yet can never block an urgent deploy: that one is a warning. Advisories in `scripts/audit-allowlist.json`
 * are skipped; each entry has the reason and a date to look again, and an entry past its date is a warning:
 *   { "advisory": "GHSA-xxxx-xxxx-xxxx", "package": "name", "reason": "why it can't apply", "reviewBy": "2027-01-31" }
 * (`advisory` is the GHSA id or pnpm's numeric id.)
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = import.meta.dirname + '/..';
const BLOCKING = new Set(['high', 'critical']);
// pnpm's way of saying no version is patched yet.
const NO_FIX = '<0.0.0';

interface Advisory {
  id: number;
  github_advisory_id?: string;
  module_name: string;
  severity: string;
  title: string;
  url: string;
  patched_versions: string;
  findings: { version: string; paths: string[] }[];
}

interface AllowlistEntry {
  advisory: string;
  package: string;
  reason: string;
  reviewBy: string;
}

const all = process.argv.includes('--all');
const annotate = process.env.GITHUB_ACTIONS === 'true';

function warn(message: string): void {
  console.warn(annotate ? `::warning::${message}` : `warning: ${message}`);
}

function error(message: string): void {
  console.error(annotate ? `::error::${message}` : `error: ${message}`);
}

const allowlist: AllowlistEntry[] = JSON.parse(
  readFileSync(join(ROOT, 'scripts/audit-allowlist.json'), 'utf8'),
);
const today = new Date().toISOString().slice(0, 10);
for (const entry of allowlist) {
  if (entry.reviewBy < today) {
    warn(
      `${entry.advisory} (${entry.package}) is allowlisted until ${entry.reviewBy}: look at it again`,
    );
  }
}

// `pnpm audit` exits non-zero whenever it finds anything, so the exit code says nothing; the JSON does.
const args = ['audit', '--json', ...(all ? [] : ['--prod'])];
const result = spawnSync('pnpm', args, {
  cwd: ROOT,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
let advisories: Advisory[];
try {
  advisories = Object.values(JSON.parse(result.stdout).advisories ?? {});
} catch {
  // The registry being down is not a reason to hold a deploy.
  warn(
    `pnpm ${args.join(' ')} gave no readable report: ${result.stderr.trim() || result.stdout.trim()}`,
  );
  process.exit(0);
}

let failed = false;
let warnings = 0;
for (const advisory of advisories) {
  if (!BLOCKING.has(advisory.severity)) continue;
  const ids = [String(advisory.id), advisory.github_advisory_id].filter(Boolean);
  const versions = [...new Set(advisory.findings.map((finding) => finding.version))].join(', ');
  const path = advisory.findings[0]?.paths[0] ?? advisory.module_name;
  const label = `${advisory.severity}: ${advisory.module_name} ${versions}, ${advisory.title} (${ids.join(', ')}, via ${path})`;

  if (allowlist.some((entry) => ids.includes(entry.advisory))) {
    console.log(`allowlisted ${label}`);
  } else if (all) {
    warnings++;
    warn(label);
  } else if (advisory.patched_versions === NO_FIX) {
    warnings++;
    warn(`${label}: no fixed version yet`);
  } else {
    failed = true;
    error(`${label}: fixed in ${advisory.patched_versions} ${advisory.url}`);
  }
}

if (failed) {
  console.error(
    '\nUpdate the parent package, or add a pnpm override in pnpm-workspace.yaml. An advisory that cannot apply to us goes in scripts/audit-allowlist.json with the reason.',
  );
  process.exit(1);
}
console.log(
  all
    ? `\nFull audit: ${warnings} high or critical advisories, warnings only.`
    : `\nNo high or critical advisory with a fix in the live dependencies (${warnings} without a fix yet).`,
);
