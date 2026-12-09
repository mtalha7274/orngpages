import { z } from 'zod';

/**
 * CLONE-IMPORT-PLAN CN1.3 / CN0.1: "Clone a website". The owner pastes a link and ticks one box; the request is checked
 * (CN4) and the new project's first message starts the clone build.
 */
export const CLONE_RIGHTS_LABEL = "This is my site, or I have the owner's permission to copy it.";

/** CN4.1: what the owner reads when the page asks for sign-ins or payments. */
export const CLONE_SECRETS_MESSAGE =
  "This page asks for sign-ins or payments, so it can't be cloned.";

export const CloneSiteRequestSchema = z.object({
  url: z.string().trim().min(3).max(2000),
  rightsConfirmed: z.literal(true, {
    error: "Confirm that this is your site, or that you have the owner's permission to copy it.",
  }),
});
export type CloneSiteRequest = z.infer<typeof CloneSiteRequestSchema>;

export const CloneSiteResponseSchema = z.object({
  /** The address as it will be captured (https added, fragment dropped). */
  url: z.string(),
  /** The new project's first message, sent by its chat to start the clone build. */
  message: z.string(),
});
export type CloneSiteResponse = z.infer<typeof CloneSiteResponseSchema>;

/** The first message of a clone: the runner knows it's a clone from `projects.clonedFrom`, not from these words. */
export function cloneFirstMessage(url: string): string {
  return `Clone ${url}`;
}
