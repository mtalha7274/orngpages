import { type Project, ProjectSchema } from '@repo/shared';
import { apiRequest } from '@/lib/api/http';

export function createProject(): Promise<Project> {
  return apiRequest('/projects', { method: 'POST', body: {}, schema: ProjectSchema });
}
