import { isIP } from 'node:net';

/** Expands an IPv6 address to its 8 groups (no `::`), lowercased and without leading zeros. */
export function ipv6Groups(address: string): string[] {
  const [head = '', tail] = address.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const fill =
    tail === undefined ? [] : Array.from({ length: 8 - left.length - right.length }, () => '0');
  return [...left, ...fill, ...right].map((group) =>
    (Number.parseInt(group, 16) || 0).toString(16),
  );
}

/** `::ffff:203.0.113.7` (an IPv4 visitor seen through an IPv6 socket) as plain IPv4; anything else trimmed. */
export function plainAddress(ip: string | null | undefined): string {
  const address = (ip ?? '').trim();
  return address.toLowerCase().startsWith('::ffff:') && isIP(address.slice(7)) === 4
    ? address.slice(7)
    : address;
}

/**
 * SECURITY-FIXES-PLAN SF6.3: the network a rate limit counts a visitor by. An IPv4 address as is; an IPv6 address by
 * its /64, because one connection owns that whole block and could otherwise take a fresh address for every request
 * (Cloudflare and Google count the same way). IPv4-mapped IPv6 counts as the IPv4 address. Anything that isn't an IP
 * is returned as given, so a caller's `'unknown'` still shares one bucket. Analytics keeps whole addresses.
 */
export function rateLimitKey(ip: string | null | undefined): string {
  const address = plainAddress(ip);
  if (isIP(address) !== 6) return address;
  return `${ipv6Groups(address).slice(0, 4).join(':')}::/64`;
}
