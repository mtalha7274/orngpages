import { request as httpRequest } from 'node:http';
import { request as httpsRequest, type RequestOptions } from 'node:https';
import { Injectable } from '@nestjs/common';

export const PINNED_FETCHER = Symbol('PINNED_FETCHER');

export interface PinnedFetchOptions {
  path: string;
  protocol: 'http' | 'https';
  timeoutMs: number;
}

export interface PinnedFetchResult {
  status: number;
  text: () => Promise<string>;
}

/**
 * B14.1.3: fetches a user-controlled `hostname` without ever letting DNS decide *where the TCP connection
 * goes* — abstracted so `DnsChecker`'s tests use a fake instead of the real network (B12.7.2's established
 * pattern, mirroring `DnsResolverPort`).
 */
export interface PinnedFetcher {
  /** The socket always connects to `ip` (our own `SITES_IPV4`/`SITES_IPV6`); `hostname` only sets the
   * `Host` header (plain HTTP) or TLS SNI + `Host` header (HTTPS). `fetch()` can't do this: it always
   * re-resolves the hostname itself and silently ignores a caller-supplied `Host` header, which is exactly
   * the DNS-rebinding gap this closes — without it, a domain could pass the DNS check pointed at our IP and
   * then rebind to an internal address before the reachability/warm-up request actually fires. */
  fetch(hostname: string, ip: string, options: PinnedFetchOptions): Promise<PinnedFetchResult>;
}

@Injectable()
export class NodePinnedFetcher implements PinnedFetcher {
  fetch(hostname: string, ip: string, options: PinnedFetchOptions): Promise<PinnedFetchResult> {
    return new Promise((resolve, reject) => {
      const requestOptions: RequestOptions = {
        host: ip,
        path: options.path,
        headers: { Host: hostname },
        timeout: options.timeoutMs,
        ...(options.protocol === 'https' ? { servername: hostname } : {}),
      };
      const performRequest = options.protocol === 'https' ? httpsRequest : httpRequest;
      const req = performRequest(requestOptions, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            text: () => Promise.resolve(Buffer.concat(chunks).toString('utf8')),
          });
        });
      });
      req.on('timeout', () => req.destroy(new Error('Request timed out')));
      req.on('error', reject);
      req.end();
    });
  }
}
