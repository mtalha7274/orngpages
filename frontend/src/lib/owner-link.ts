/**
 * ANALYTICS-SEO-PLAN AS2.8: the owner opening their own live site. `#no-count` tells the site's runtime to stop
 * counting visits from this device (remembered there only), so Analytics shows customers, not the owner.
 * Links the owner shares with others never carry it.
 */
export function ownerViewUrl(url: string): string {
  return `${url.replace(/#.*$/, '')}#no-count`;
}
