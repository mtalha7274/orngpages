import { createServer, type Server } from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import type { Queue } from 'bullmq';
import { Counter, collectDefaultMetrics, Gauge, Histogram, Registry } from 'prom-client';

/**
 * B14.2.3 / B10.2.7 / B11.5.3: Prometheus metrics for every process. Each process has its own registry; the
 * api and sites processes serve it at `/metrics`, the worker on `WORKER_METRICS_PORT`. Set `METRICS_TOKEN` to
 * require `Authorization: Bearer <token>` (do this anywhere the port is reachable from outside).
 */
export const registry = new Registry();
collectDefaultMetrics({ register: registry });

const SECONDS = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120];

export const httpRequestSeconds = new Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request latency',
  labelNames: ['process', 'method', 'route', 'status'] as const,
  buckets: SECONDS,
  registers: [registry],
});

export const agentRunSeconds = new Histogram({
  name: 'agent_run_duration_seconds',
  help: 'Agent run duration, from start to the final message',
  labelNames: ['status'] as const,
  buckets: SECONDS,
  registers: [registry],
});

export const agentFirstTextSeconds = new Histogram({
  name: 'agent_first_text_seconds',
  help: 'Time from a run starting to the first visible text or step (AGENT-PLAN A10.7)',
  buckets: SECONDS,
  registers: [registry],
});

/** FOLLOW-THROUGH-PLAN T7.1: how long each model call waits for its first chunk (reasoning included). A slow host
 * shows up here as a long wait, not as a long answer. */
export const agentFirstTokenSeconds = new Histogram({
  name: 'agent_first_token_seconds',
  help: 'Time from a model call starting to its first streamed chunk',
  labelNames: ['lane'] as const,
  buckets: SECONDS,
  registers: [registry],
});

export const aiCostUsd = new Counter({
  name: 'ai_cost_usd_total',
  help: 'Model spend in USD',
  labelNames: ['purpose', 'model'] as const,
  registers: [registry],
});

export const aiTokens = new Counter({
  name: 'ai_tokens_total',
  help: 'Model tokens',
  labelNames: ['purpose', 'kind'] as const,
  registers: [registry],
});

export const publishSeconds = new Histogram({
  name: 'publish_duration_seconds',
  help: 'Publish pipeline timing per phase: queue wait, render, upload, total (B10.2.7)',
  labelNames: ['phase'] as const,
  buckets: SECONDS,
  registers: [registry],
});

export const publishOutcomes = new Counter({
  name: 'publish_total',
  help: 'Publish jobs by outcome',
  labelNames: ['outcome'] as const,
  registers: [registry],
});

export const leadNotifySeconds = new Histogram({
  name: 'lead_notification_seconds',
  help: 'Lead submitted → owner notification email sent (B11.5.3 SLA)',
  buckets: [1, 2, 5, 10, 30, 60, 300, 900],
  registers: [registry],
});

export const domainChecks = new Counter({
  name: 'domain_checks_total',
  help: 'DNS checks by resulting status',
  labelNames: ['status'] as const,
  registers: [registry],
});

export const webhookFailures = new Counter({
  name: 'webhook_failures_total',
  help: 'Webhooks that failed to process',
  labelNames: ['source'] as const,
  registers: [registry],
});

export const siteRequests = new Counter({
  name: 'site_requests_total',
  help: 'Published-site requests by status and file cache result',
  labelNames: ['status', 'cache'] as const,
  registers: [registry],
});

export const queueDepth = new Gauge({
  name: 'queue_jobs',
  help: 'BullMQ jobs per queue and state',
  labelNames: ['queue', 'state'] as const,
  registers: [registry],
});

/** Queue depth is read from Redis on each scrape. */
export function trackQueues(queues: Queue[]): void {
  queueDepth.reset();
  const collect = async () => {
    await Promise.all(
      queues.map(async (queue) => {
        const counts = await queue.getJobCounts('waiting', 'active', 'delayed', 'failed');
        for (const [state, count] of Object.entries(counts)) {
          queueDepth.set({ queue: queue.name, state }, count);
        }
      }),
    );
  };
  (queueDepth as unknown as { collect: () => Promise<void> }).collect = collect;
}

/** Express middleware timing every request (route template, not the raw URL, to keep labels bounded). */
export function httpMetrics(processName: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const end = httpRequestSeconds.startTimer({ process: processName, method: req.method });
    res.on('finish', () => {
      const route = (req.route as { path?: string } | undefined)?.path ?? 'unmatched';
      end({ route: `${req.baseUrl}${route}`, status: String(res.statusCode) });
    });
    next();
  };
}

function authorized(header: string | undefined): boolean {
  const token = process.env.METRICS_TOKEN;
  return !token || header === `Bearer ${token}`;
}

/** `GET /metrics` for an Express app. */
export async function metricsHandler(req: Request, res: Response): Promise<void> {
  if (!authorized(req.headers.authorization)) {
    res.status(401).end();
    return;
  }
  res.setHeader('Content-Type', registry.contentType);
  res.end(await registry.metrics());
}

/** The worker has no HTTP server of its own: a tiny one just for `/metrics`. */
export function serveWorkerMetrics(port: number): Server {
  const server = createServer((req, res) => {
    if (req.url !== '/metrics' || !authorized(req.headers.authorization)) {
      res.statusCode = req.url === '/metrics' ? 401 : 404;
      res.end();
      return;
    }
    void (async () => {
      const body = await registry.metrics();
      res.setHeader('Content-Type', registry.contentType);
      res.end(body);
    })();
  });
  server.listen(port);
  return server;
}
