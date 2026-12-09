import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

/** CHAT-BUILDER-PLAN Y1.6: one owner message, the lane it needs and how many separate requests it holds. */
export const RoutingCaseSchema = z.object({
  text: z.string().min(1),
  lane: z.enum(['quick', 'build', 'ask']),
  requests: z.number().int().min(1).max(8),
  source: z.enum(['production', 'eval', 'written']),
  pointed: z.boolean().optional(),
  lang: z.string().optional(),
});
export type RoutingCase = z.infer<typeof RoutingCaseSchema>;

const RoutingSetSchema = z.object({
  description: z.string(),
  messages: z.array(RoutingCaseSchema),
});

export function loadRoutingSet(): RoutingCase[] {
  return RoutingSetSchema.parse(
    JSON.parse(readFileSync(join(__dirname, 'routing-set.json'), 'utf8')),
  ).messages;
}
