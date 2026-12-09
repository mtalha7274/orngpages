import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';

// TODO(B1.5.3): BullMQ processors keep the worker alive once queues exist; remove this keep-alive then.
@Injectable()
export class WorkerLifecycleService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('worker');
  private keepAlive: NodeJS.Timeout | undefined;

  onApplicationBootstrap() {
    this.keepAlive = setInterval(() => undefined, 60_000);
    this.logger.log('Worker ready (no queues registered yet)');
  }

  onApplicationShutdown() {
    clearInterval(this.keepAlive);
  }
}
