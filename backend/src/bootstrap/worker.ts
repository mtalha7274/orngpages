import 'reflect-metadata';
import { Logger as PinoLogger } from 'nestjs-pino';
import type { DynamicModule, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { runProcess } from '../common/run-process';
import { serveWorkerMetrics } from '../observability/metrics';
import { initSentry } from '../observability/sentry';

/** OPEN-SOURCE-PLAN OS1.3.6: starts the worker with a root module (the core's or the hosted product's). */
export function startWorker(root: Type | DynamicModule): void {
  initSentry('worker');
  void runProcess('worker', async () => {
    const app = await NestFactory.createApplicationContext(root, {
      abortOnError: false,
      bufferLogs: true,
    });
    app.useLogger(app.get(PinoLogger));
    app.enableShutdownHooks();
    const metricsPort = Number(process.env.WORKER_METRICS_PORT ?? 0);
    if (metricsPort > 0) {
      serveWorkerMetrics(metricsPort);
    }
  });
}
