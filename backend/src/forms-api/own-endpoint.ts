import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isPublicAddress } from '../chat/links/link-reader';
import { isPlatformOrigin } from './form-origin';

export type OwnEndpointResult = { ok: true; url: string } | { ok: false; message: string };

/**
 * CLONE-IMPORT-PLAN LF4.3: the owner's own address their forms post to (Formspree, Zapier, Basin, their server). The
 * visitor's browser posts there, not our server, but it is checked like every outside address anyway: https, no
 * custom port or credentials, a name (not an IP) that resolves only to public addresses, and not one of ours.
 */
export async function checkOwnEndpoint(
  raw: string,
  platformDomains: string[],
  resolve: (host: string) => Promise<string[]> = async (host) =>
    (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address),
): Promise<OwnEndpointResult> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, message: 'That does not look like a web address.' };
  }
  if (url.protocol !== 'https:') {
    return { ok: false, message: 'Use an https:// address.' };
  }
  if (url.username || url.password || url.port) {
    return { ok: false, message: 'Leave out any user name, password or port.' };
  }
  const host = url.hostname.replace(/\.$/, '');
  if (isIP(host.replace(/^\[|\]$/g, '')) !== 0 || !host.includes('.')) {
    return { ok: false, message: "Use the service's web address, not an IP address." };
  }
  if (isPlatformOrigin(url.origin, platformDomains)) {
    return {
      ok: false,
      message: 'That is our own address. Leave it empty to get submissions in Leads.',
    };
  }
  const addresses = await resolve(host).catch(() => []);
  if (addresses.length === 0) {
    return { ok: false, message: `We couldn't find ${host}.` };
  }
  if (!addresses.every((address) => isPublicAddress(address))) {
    return { ok: false, message: "That address can't take form posts." };
  }
  url.hash = '';
  return { ok: true, url: url.href };
}
