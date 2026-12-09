import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CircleDollarSign, Globe, Rocket, Mail, ShoppingBag } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { formatRelativeTime } from '@/features/agent/format-time';
import { queryKeys } from '@/lib/api/query-keys';
import { markAllNotificationsRead, markNotificationRead, notificationsQuery } from './api';

const TYPE_ICON = {
  lead: Mail,
  domain: Globe,
  billing: CircleDollarSign,
  publish: Rocket,
  order: ShoppingBag,
};

interface NotificationsBellProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Phones: no bell of its own. The list opens from the top bar's account menu, anchored to this hidden spot. */
  anchorClassName?: string;
  /** Extra classes for the bell button (the builder's top bar makes it smaller). */
  className?: string;
}

/** Popover list of notifications with an unread badge (F10.3). */
export function NotificationsBell({
  open,
  onOpenChange,
  anchorClassName,
  className,
}: NotificationsBellProps = {}) {
  const queryClient = useQueryClient();
  const { data } = useQuery(notificationsQuery());
  const items = data?.items ?? [];
  const severalSites =
    new Set(items.flatMap((item) => (item.siteName ? [item.siteName] : []))).size > 1;
  const unreadCount = data?.unreadCount ?? 0;

  const openNotification = (notificationId: string) => {
    void markNotificationRead(notificationId).then(() =>
      queryClient.setQueryData(queryKeys.notifications(), (current: typeof data) => {
        if (!current) {
          return current;
        }
        const updated = current.items.map((entry) =>
          entry.id === notificationId ? { ...entry, read: true } : entry,
        );
        return { items: updated, unreadCount: updated.filter((entry) => !entry.read).length };
      }),
    );
  };

  const markAllRead = () => {
    void markAllNotificationsRead().then(() =>
      queryClient.setQueryData(
        queryKeys.notifications(),
        (current: typeof data) =>
          current && {
            items: current.items.map((entry) => ({ ...entry, read: true })),
            unreadCount: 0,
          },
      ),
    );
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      {anchorClassName !== undefined ? (
        <PopoverAnchor asChild>
          <span aria-hidden className={anchorClassName} />
        </PopoverAnchor>
      ) : (
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Notifications"
            className={cn('relative', className)}
          >
            <Bell aria-hidden />
            {unreadCount > 0 && (
              <Badge className="absolute -top-1 -right-1 h-4 min-w-4 justify-center rounded-full bg-signature-light px-1 text-[10px] text-signature-light-foreground ring-2 ring-background">
                {unreadCount > 9 ? '9+' : unreadCount}
              </Badge>
            )}
          </Button>
        </PopoverTrigger>
      )}
      {/* Clipped to its rounded corners; rows sit inset with their own radius, like a menu's items. */}
      <PopoverContent align="end" className="w-80 gap-0 overflow-hidden p-0">
        <div className="flex items-center justify-between border-b border-foreground/10 py-1.5 pr-1.5 pl-4">
          <span className="text-sm font-medium">Notifications</span>
          {unreadCount > 0 && (
            <Button type="button" variant="ghost" size="sm" onClick={markAllRead}>
              Mark all as read
            </Button>
          )}
        </div>
        {items.length === 0 ? (
          <p className="p-4 text-center text-sm text-muted-foreground">
            Nothing yet. New messages and project updates will show up here.
          </p>
        ) : (
          <ul className="flex max-h-96 stagger flex-col gap-0.5 overflow-y-auto p-1.5">
            {items.map((notification) => {
              // M4.3: with notifications from more than one site, each says which.
              const site = severalSites ? notification.siteName : null;
              const Icon = TYPE_ICON[notification.type];
              return (
                <li key={notification.id}>
                  <Link
                    to={notification.link}
                    onClick={() => openNotification(notification.id)}
                    className="flex items-start gap-2.5 rounded-xl px-2.5 py-2 text-sm transition-colors outline-none hover:bg-foreground/[0.06] focus-visible:bg-foreground/[0.06]"
                  >
                    <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <span className="flex-1">
                      <span className="block font-medium">{notification.title}</span>
                      <span className="block text-xs text-muted-foreground">
                        {notification.body}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {site ? `${site} · ` : ''}
                        {formatRelativeTime(notification.createdAt)}
                      </span>
                    </span>
                    {!notification.read && (
                      <span
                        aria-hidden
                        className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary"
                      />
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
