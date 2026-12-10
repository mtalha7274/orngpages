import { type CreateProjectRequest, type Project, ProjectSchema } from '@repo/shared';
import { apiRequest } from '@/lib/api/http';

export function createProject(input: CreateProjectRequest = {}): Promise<Project> {
  return apiRequest('/projects', {
    method: 'POST',
    body: input,
    schema: ProjectSchema,
  });
}
