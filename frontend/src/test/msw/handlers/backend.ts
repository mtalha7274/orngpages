import type { ProjectBackendState } from '@repo/shared/backend';
import { http, HttpResponse } from 'msw';

/** EXTERNAL-BACKEND-PLAN: an account without the feature (the default). Tests override it. */
export const NO_BACKEND: ProjectBackendState = {
  available: false,
  canManage: true,
  blocked: null,
  connections: [],
  backend: null,
};

export const backendHandlers = [
  http.get('*/api/v1/projects/:projectId/backend', () => HttpResponse.json(NO_BACKEND)),
  http.get('*/api/v1/integrations/supabase', () =>
    HttpResponse.json({ available: false, connections: [] }),
  ),
];
