import type { Project } from '@repo/shared';
import { useSuspenseQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { projectQuery } from './api';

/** The current project. Its route loader has already cached it, so this never suspends on first render. */
export function useProject(): Project {
  const { projectId = '' } = useParams();
  return useSuspenseQuery(projectQuery(projectId)).data;
}
