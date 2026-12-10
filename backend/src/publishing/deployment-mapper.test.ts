import { describe, expect, it } from 'vitest';
import { AppConfigService } from '../config/app-config.service';
import type { DeploymentEntity } from '../database/entities';
import { toDeploymentResponse } from './deployment-mapper';

const config = new AppConfigService({
  ROOT_DOMAIN: 'lvh.me',
  APP_URL: 'https://app.lvh.me',
  API_URL: 'https://app.lvh.me',
});

function deployment(overrides: Partial<DeploymentEntity>): DeploymentEntity {
  return {
    id: 'deploy-1',
    projectId: 'project-1',
    status: 'LIVE',
    contentVersion: 3,
    snapshot: {} as never,
    storagePrefix: null,
    triggeredBy: 'OWNER',
    error: null,
    isRollback: false,
    changeSummaries: [],
    restorable: true,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    liveAt: new Date('2026-01-01T00:00:01Z'),
    ...overrides,
  } as DeploymentEntity;
}

const project = { slug: 'acme', customDomain: null };

describe('toDeploymentResponse (B10.5.1)', () => {
  it('maps QUEUED to PREPARING, matching the frontend contract', () => {
    const response = toDeploymentResponse(deployment({ status: 'QUEUED' }), project, config);
    expect(response.status).toBe('PREPARING');
    expect(response.url).toBeNull();
  });

  it('maps SUPERSEDED to LIVE so past deployments never regress in the versions list', () => {
    const response = toDeploymentResponse(deployment({ status: 'SUPERSEDED' }), project, config);
    expect(response.status).toBe('LIVE');
    expect(response.url).toBe('https://acme.lvh.me');
  });

  it('prefers the custom domain for the url once one is connected', () => {
    const response = toDeploymentResponse(
      deployment({ status: 'LIVE' }),
      {
        slug: 'acme',
        customDomain: 'acme.com',
      },
      config,
    );
    expect(response.url).toBe('https://acme.com');
  });

  it("serves the site on the dashboard's scheme: http on a trial on this computer", () => {
    const local = new AppConfigService({
      ROOT_DOMAIN: 'orngpages.localhost',
      APP_URL: 'http://orngpages.localhost',
      API_URL: 'http://orngpages.localhost',
    });
    const response = toDeploymentResponse(deployment({ status: 'LIVE' }), project, local);
    expect(response.url).toBe('http://acme.orngpages.localhost');
  });

  it('reports a null url for a deployment that never went live', () => {
    const response = toDeploymentResponse(deployment({ status: 'FAILED' }), project, config);
    expect(response.url).toBeNull();
  });

  it('folds any non-AI triggering actor to OWNER for the API contract', () => {
    const response = toDeploymentResponse(deployment({ triggeredBy: 'SYSTEM' }), project, config);
    expect(response.publishedBy).toBe('OWNER');
  });
});
