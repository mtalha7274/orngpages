/** B4.2.5: a published site's old address keeps redirecting (301) to the new one for 30 days after a slug
 * change. The value is the project id; the `sites` host reads it when no project has that slug any more. */
export const SLUG_REDIRECT_TTL_SECONDS = 30 * 24 * 60 * 60;

export function slugRedirectKey(slug: string): string {
  return `slug-redirect:${slug}`;
}
