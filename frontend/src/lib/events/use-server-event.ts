import type { ServerEvent } from '@repo/shared';
import { useEffect, useRef } from 'react';
import { onServerEvent } from './event-bus';

/** Typed subscription to one server event type; the handler doesn't need to be memoized (F10.1.2). */
export function useServerEvent<TType extends ServerEvent['type']>(
  type: TType,
  handler: (event: Extract<ServerEvent, { type: TType }>) => void,
) {
  const handlerRef = useRef(handler);
  useEffect(() => {
    handlerRef.current = handler;
  }, [handler]);

  useEffect(
    () =>
      onServerEvent(type, (event) => {
        if (event.type === type) {
          handlerRef.current(event as Extract<ServerEvent, { type: TType }>);
        }
      }),
    [type],
  );
}
