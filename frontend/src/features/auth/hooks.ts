import type { AccountFeature, SessionUser } from '@repo/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { toast } from '@/lib/toast';
import { queryKeys } from '@/lib/api/query-keys';
import { currentUserQuery, deleteAccount, logout, logoutAll, updateProfile } from './api';
import { useAuthStore } from './auth-store';
import { broadcastAuthEvent } from './session';

/** The signed-in owner: fresh from `GET /me` when loaded, otherwise the user from the session. */
export function useCurrentUser(): SessionUser | null {
  const status = useAuthStore((state) => state.status);
  const sessionUser = useAuthStore((state) => state.user);
  const { data } = useQuery({ ...currentUserQuery(), enabled: status === 'authenticated' });
  return status === 'authenticated' ? (data ?? sessionUser) : null;
}

/** CLONE-IMPORT-PLAN AF1.3: whether the signed-in owner has an account feature (switched on, or public). */
export function useHasFeature(feature: AccountFeature): boolean {
  return useCurrentUser()?.features.includes(feature) ?? false;
}

/** MCP-FIRST-PLAN MF1.5: whether this owner has the builder's AI chat (switched off site-wide in the admin, or kept for
 * this account). An older session without the field has it. */
export function useBuilderChat(): boolean {
  return useCurrentUser()?.builderChat !== false;
}

/**
 * YOUR-AI-PLAN YA3.4, YA3.6: whether "Ask AI" has somewhere to go: the builder's AI chat, or the message field to the
 * owner's own connected AI.
 */
export function useCanAskAi(): boolean {
  const builderChat = useBuilderChat();
  const canConnect = useHasFeature('mcp');
  return builderChat || canConnect;
}

/** OPEN-SOURCE-PLAN OS5: this install has the Terminal (self-hosted), so a project can start in it. */
export function useHasTerminal(): boolean {
  return useCurrentUser()?.terminal === true;
}

export function useLogout() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  return useMutation({
    mutationFn: logout,
    meta: { suppressErrorToast: true },
    // Sign out locally even if the server call fails.
    onSettled: () => {
      useAuthStore.getState().clearSession();
      queryClient.clear();
      broadcastAuthEvent({ type: 'logout' });
      // TODO(F10.1.4): close the events stream here.
      void navigate('/login', { replace: true });
    },
  });
}

/** "Log out everywhere" (F12.6.3): revokes every refresh token family, then signs out locally like logout. */
export function useLogoutAll() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  return useMutation({
    mutationFn: logoutAll,
    onSuccess: () => {
      useAuthStore.getState().clearSession();
      queryClient.clear();
      broadcastAuthEvent({ type: 'logout' });
      void navigate('/login', { replace: true });
    },
  });
}

export function useUpdateProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateProfile,
    onSuccess: (user) => {
      useAuthStore.getState().setUser(user);
      queryClient.setQueryData(queryKeys.currentUser(), user);
    },
  });
}

/** Delete account (F12.6.4): the server cancels billing and takes sites offline; the client just signs out. */
export function useDeleteAccount() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  return useMutation({
    mutationFn: deleteAccount,
    onSuccess: () => {
      useAuthStore.getState().clearSession();
      queryClient.clear();
      broadcastAuthEvent({ type: 'logout' });
      // No dedicated goodbye screen: the toast survives the navigation and stands in for one.
      toast("Your account has been deleted. We're sorry to see you go.");
      void navigate('/login', { replace: true });
    },
  });
}
