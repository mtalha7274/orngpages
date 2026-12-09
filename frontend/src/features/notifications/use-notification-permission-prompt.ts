import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { toast } from '@/lib/toast';
import { useAuthStore } from '@/features/auth/auth-store';
import { projectsQuery } from '@/features/projects/api';

const PROMPTED_KEY = 'orngpages-notif-permission-prompted';

/** Soft, one-time prompt after the first publish — never on page load (F10.2.3). */
export function useNotificationPermissionPrompt() {
  const isAuthenticated = useAuthStore((state) => state.status === 'authenticated');
  const { data: projects } = useQuery({ ...projectsQuery(), enabled: isAuthenticated });
  const promptedRef = useRef(false);
  const everPublished = projects?.some((project) => project.liveContentVersion !== null) ?? false;

  useEffect(() => {
    if (
      promptedRef.current ||
      typeof Notification === 'undefined' ||
      Notification.permission !== 'default'
    ) {
      return;
    }
    if (!everPublished) {
      return;
    }
    promptedRef.current = true;

    let alreadyPrompted = false;
    try {
      alreadyPrompted = sessionStorage.getItem(PROMPTED_KEY) === '1';
    } catch {
      // Storage unavailable; fall through and prompt anyway rather than never.
    }
    if (alreadyPrompted) {
      return;
    }
    try {
      sessionStorage.setItem(PROMPTED_KEY, '1');
    } catch {
      // Best effort — worst case this prompts again next session.
    }
    toast('Get notified instantly when someone contacts you', {
      action: { label: 'Enable', onClick: () => void Notification.requestPermission() },
    });
  }, [everPublished]);
}
