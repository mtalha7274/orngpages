/**
 * One content migration (B5.6.2): bumps rows whose `schemaVersion` is exactly `fromVersion` up to
 * `fromVersion + 1` for the given section `type` (or every type, if `type` is omitted). Migrations are
 * authored as `NNN-description.ts` files in this directory, each exporting one as `default`, and are applied
 * in filename order — so a row several versions behind runs through each intermediate migration in turn.
 */
export interface ContentMigration {
  fromVersion: number;
  /** Restrict to one section type, or omit to run for every type at this version. */
  type?: string;
  migrate(content: unknown): unknown;
}
