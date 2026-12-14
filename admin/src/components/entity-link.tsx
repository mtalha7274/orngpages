import { createContext, type MouseEventHandler, type ReactNode, useContext } from 'react';
import { Link } from 'react-router';
import type { AdminEdition } from '@/edition/types';

const PATHS = { user: 'users', site: 'sites', chat: 'chats', bot: 'bot/bots' } as const;

/**
 * Which of an account's, a site's and a chat's pages this edition has (OPEN-SOURCE-PLAN OS1.3), given by the app from
 * `@edition`. A context, not an import: the hosted pages use these links too, and importing the edition here would
 * make a cycle.
 */
export const EditionPagesContext = createContext<AdminEdition['pages']>({
  user: false,
  site: false,
  chat: false,
});

/** A link to an account's, a site's or a chat's page, or plain text where this edition has no such page. */
export function EntityLink({
  kind,
  id,
  className,
  onClick,
  children,
}: {
  kind: keyof typeof PATHS;
  id: string;
  className?: string;
  onClick?: MouseEventHandler;
  children: ReactNode;
}) {
  const pages = useContext(EditionPagesContext);
  if (!pages[kind]) {
    return <span className={className?.replace('hover:underline', '').trim()}>{children}</span>;
  }
  return (
    <Link to={`/${PATHS[kind]}/${id}`} onClick={onClick} className={className}>
      {children}
    </Link>
  );
}

/** A run's "Chat" link, or nothing where this edition has no chat pages. */
export function ChatLink({
  sessionId,
  onClick,
}: {
  sessionId: string;
  onClick?: MouseEventHandler;
}) {
  const pages = useContext(EditionPagesContext);
  if (!pages.chat) return null;
  return (
    <Link
      to={`/chats/${sessionId}`}
      onClick={onClick}
      className="text-xs text-slate underline decoration-pebble decoration-2 underline-offset-4 hover:decoration-slate"
    >
      Chat
    </Link>
  );
}
