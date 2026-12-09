import { PRODUCT_NAME } from '@repo/shared';
import { useEffect } from 'react';
import { useMatches } from 'react-router';

const APP_NAME = PRODUCT_NAME;

export interface RouteHandle {
  title?: string;
}

function hasTitle(handle: unknown): handle is Required<RouteHandle> {
  return (
    typeof handle === 'object' &&
    handle !== null &&
    'title' in handle &&
    typeof handle.title === 'string'
  );
}

export function formatDocumentTitle(title?: string, unreadCount = 0): string {
  const base = title ? `${title} · ${APP_NAME}` : APP_NAME;
  return unreadCount > 0 ? `(${unreadCount}) ${base}` : base;
}

/** Sets the route title with the unread notification count. */
export function useDocumentTitle(unreadCount = 0) {
  const title = useMatches()
    .map(({ handle }) => handle)
    .findLast(hasTitle)?.title;

  useEffect(() => {
    document.title = formatDocumentTitle(title, unreadCount);
  }, [title, unreadCount]);
}
