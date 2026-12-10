import type { ServerEvent } from '@repo/shared';
import { Controller, Get, Headers, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { EventBus, type ReplayedEvent, streamIdAfter } from './event-bus.service';
import { EventsStreamRegistry } from './events-stream.service';

const PING_INTERVAL_MS = 25_000;
/** A Redis stream id, as `Last-Event-ID` must be. */
const STREAM_ID = /^\d+-\d+$/;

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

    // 2026-12-10: a stream opened without `Last-Event-ID` (a tab that has had no event yet) starts from the newest
    // event, and says so in an `id:` line: the tab then has a cursor, so a later reconnect replays what it missed
    // while it was down (an AI app making a project while the stream dropped) instead of losing it.
    const resumeFrom = lastEventId && STREAM_ID.test(lastEventId) ? lastEventId : undefined;
    const cursor = resumeFrom ?? (await this.events.latestId(user.id));
    let sent = cursor;
    const send = (id: string, event: ServerEvent) => {
      if (!streamIdAfter(id, sent)) return; // Already replayed.
      sent = id;
      writeEvent(res, id, event);
    };
    // Subscribed before the backlog is read, so an event published in between isn't lost; live events wait in
    // `pending` until the backlog is out.
    let pending: ReplayedEvent[] | null = [];
    const unsubscribePromise = this.events.subscribe(user.id, (event, id) => {
      if (pending) pending.push({ id, event });
      else send(id, event);
    });
    let pingTimer: NodeJS.Timeout | undefined;
    let deregister: (() => void) | undefined;
    req.on('close', () => {
      clearInterval(pingTimer);
      deregister?.();
      void unsubscribePromise.then((unsubscribe) => unsubscribe());
    });
    await unsubscribePromise;
    if (!resumeFrom) res.write(`id: ${cursor}\n\n`);
    for (const { id, event } of await this.events.replay(user.id, cursor)) send(id, event);
    for (const { id, event } of pending) send(id, event);
    pending = null;
    if (req.destroyed) return; // Closed while the backlog was read: the close handler already cleaned up.

    pingTimer = setInterval(() => res.write(': ping\n\n'), PING_INTERVAL_MS);
    deregister = this.registry.register(user.id, {
      close: () => {
        clearInterval(pingTimer);
        res.end();
      },
    });
  }
}
