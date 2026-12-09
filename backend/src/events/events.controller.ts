import type { ServerEvent } from '@repo/shared';
import { Controller, Get, Headers, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { EventBus, type ReplayedEvent } from './event-bus.service';
import { EventsStreamRegistry } from './events-stream.service';

const PING_INTERVAL_MS = 25_000;

function writeEvent(res: Response, id: string, event: ServerEvent): void {
  const { type, ...rest } = event;
  res.write(`id: ${id}\nevent: ${type}\ndata: ${JSON.stringify(rest)}\n\n`);
}

/** `GET /events` (B11.6.1): the app-wide SSE stream `EventsProvider` opens for the whole session. */
@Controller('events')
export class EventsController {
  constructor(
    private readonly events: EventBus,
    private readonly registry: EventsStreamRegistry,
  ) {}

  @Get()
  async stream(
    @CurrentUser() user: CurrentUserPayload,
    @Req() req: Request,
    @Res() res: Response,
    @Headers('last-event-id') lastEventId: string | undefined,
  ): Promise<void> {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Accel-Buffering', 'no');
    res.write('retry: 5000\n\n');
    res.flushHeaders();

    if (lastEventId) {
      const backlog: ReplayedEvent[] = await this.events.replay(user.id, lastEventId);
      for (const { id, event } of backlog) {
        writeEvent(res, id, event);
      }
    }

    const pingTimer = setInterval(() => res.write(': ping\n\n'), PING_INTERVAL_MS);
    const unsubscribePromise = this.events.subscribe(user.id, (event, id) => {
      writeEvent(res, id, event);
    });

    const deregister = this.registry.register(user.id, {
      close: () => {
        clearInterval(pingTimer);
        res.end();
      },
    });

    req.on('close', () => {
      clearInterval(pingTimer);
      deregister();
      void unsubscribePromise.then((unsubscribe) => unsubscribe());
    });
  }
}
