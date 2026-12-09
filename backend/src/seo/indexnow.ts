/**
 * ANALYTICS-SEO-PLAN AS1.8: IndexNow tells Bing, Yandex and the other members about changed pages at once (Google
 * isn't one; it reads the sitemap). One platform key; each site serves it at `/<key>.txt`, which proves we may submit
 * that host's pages.
 */
export const INDEXNOW_JOB = 'indexnow';
const ENDPOINT = 'https://api.indexnow.org/indexnow';
/** IndexNow takes up to 10,000 URLs a request; a site has far fewer. */
const MAX_URLS = 10_000;

export interface IndexNowJob {
  host: string;
  paths: string[];
}

/** Whether a host is a real public site (not `localhost`, a dev domain or an IP address). */
export function submittableHost(host: string): boolean {
  return (
    /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) &&
    !/\.(localhost|test|local|internal)$/.test(host) &&
    !/^\d+(\.\d+){3}$/.test(host)
  );
}

export async function submitIndexNow(key: string, job: IndexNowJob): Promise<void> {
  const urlList = [...new Set(job.paths)]
    .slice(0, MAX_URLS)
    .map((path) => `https://${job.host}${path}`);
  if (urlList.length === 0) {
    return;
  }
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      host: job.host,
      key,
      keyLocation: `https://${job.host}/${key}.txt`,
      urlList,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  // 200 and 202 are both success; 422 means the URLs aren't on this host, 429 too many requests.
  if (!response.ok) {
    throw new Error(`IndexNow answered ${response.status}`);
  }
}
