import { z } from 'zod';

/**
 * B9.8.1's scenario format, as JSON rather than YAML: the same seed/steps/assertions shape, but without
 * adding a new dependency just to parse a format we don't otherwise need (`js-yaml` isn't a direct
 * dependency of any process in this repo). Every other part of B9.8 works the same either way.
 */
export const ScenarioSeedSectionSchema = z.object({
  /** A `SectionType` — kept as a bare string here so a new type doesn't need this schema to change. */
  type: z.string(),
});

export const ScenarioSeedSchema = z.object({
  sections: z.array(ScenarioSeedSectionSchema).min(1),
  brand: z.string().optional(),
  content: z.string().optional(),
});

export const ScriptedToolCallSchema = z.object({
  name: z.string(),
  /** `$<sectionType>` in a string value is resolved to that seeded section's real id at run time (B9.8's
   * scenarios can't know a DB-generated UUID ahead of time). */
  arguments: z.record(z.string(), z.unknown()).default({}),
});

export const ScriptedResponseSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string() }),
  z.object({ kind: z.literal('toolCalls'), calls: z.array(ScriptedToolCallSchema).min(1) }),
]);

export const ScenarioAssertionsSchema = z.object({
  toolsCalled: z.array(z.string()).default([]),
  toolsNotCalled: z.array(z.string()).default([]),
  /** [min, max] options.presented count, when a `present_options` call is expected. */
  optionsCount: z.tuple([z.number().int(), z.number().int()]).optional(),
  /** No `page.updated` event at all this turn. */
  noMutation: z.boolean().optional(),
  /** At least one saved change (`page.updated`) this turn. */
  mutation: z.boolean().optional(),
  /** Tools that must have returned an error at least once (e.g. a broken edit the build gate refused). */
  toolsFailed: z.array(z.string()).default([]),
  /** Code-site files after the turn (CODE-SITE-PLAN C5.5). */
  fileContains: z.array(z.object({ path: z.string(), text: z.string() })).default([]),
  fileNotContains: z.array(z.object({ path: z.string(), text: z.string() })).default([]),
  /** Text the model must have been sent in its last call (e.g. visitor text wrapped in <untrusted_data>). */
  promptContains: z.array(z.string()).default([]),
  /** AGENT-QUALITY-PLAN AQ3.4: text the turn's very last model call must have been sent (orchestration mode), e.g. the
   * error of an edit that failed before a nudge, which the nudge's call must still see. */
  lastPromptContains: z.array(z.string()).default([]),
  /** Real-model runs (B9.8.2), where a model may route differently from the script: any one of these tools
   * is fine (default `toolsCalled`), `realMutation` overrides whether the site must (true) / must not (false)
   * change, or doesn't matter (null), and `realFileContains` must hold afterwards. */
  realToolsAnyOf: z.array(z.string()).optional(),
  realMutation: z.boolean().nullable().optional(),
  realFileContains: z.array(z.object({ path: z.string(), text: z.string() })).default([]),
});

export const ScenarioTurnSchema = z.object({
  userMessage: z.string(),
  scripted: z.array(ScriptedResponseSchema).min(1),
  assertions: ScenarioAssertionsSchema,
});

export const ScenarioSchema = z.object({
  id: z.string(),
  description: z.string(),
  seed: ScenarioSeedSchema,
  turns: z.array(ScenarioTurnSchema).min(1),
});
export type Scenario = z.infer<typeof ScenarioSchema>;
