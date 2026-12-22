import { PublicPlatformStatusSchema } from '@repo/shared';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';

/** `GET /platform/status` (public): the builder chat switch, MCP for everyone, and (OPEN-SOURCE-PLAN OS1.1) whether
 * this is a single-owner install and its sign-up is still open. */
export const platformStatusQuery = () =>
  queryOptions({
    queryKey: queryKeys.platformStatus(),
    queryFn: () =>
      apiRequest('/platform/status', {
        authenticated: false,
        schema: PublicPlatformStatusSchema,
      }),
    staleTime: 60_000,
  });

/** OS1.1: false once a single-owner install has its owner (the sign-up page then says so). True while loading or on
 * an error, so the hosted product never hides its sign-up. */
export function useSignupOpen(): boolean {
  const { data } = useQuery(platformStatusQuery());
  return data?.signupOpen ?? true;
}

/** OS2.4: a fresh single-owner install's owner signs up with its setup code (and not with Google). */
export function useSetupCodeNeeded(): boolean {
  const { data } = useQuery(platformStatusQuery());
  return data?.setupCode ?? false;
}

/**
 * EXTERNAL-BACKEND-PLAN EB0.25: our own database, sign-in and files are on for everyone. True while loading, so a page
 * never drops what we still offer.
 */
export function useBuiltInBackendForEveryone(): boolean {
  const { data } = useQuery(platformStatusQuery());
  return data?.builtInBackend ?? true;
}

/** OS1.1: a self-hosted single-owner install (no plans, credits or legal pages of ours). */
export function useSingleOwner(): boolean {
  const { data } = useQuery(platformStatusQuery());
  return data?.singleOwner ?? false;
}
