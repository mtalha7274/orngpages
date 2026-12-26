import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { GitHubAppService } from './github-app.service';
import { GitHubQueue, type GitHubWebhookJob } from './github-queue';

/** CE5.7: `X-Hub-Signature-256` (`sha256=<hex>`) over the raw body, compared in constant time. */
export function verifySignature(
  secret: string,
  rawBody: Buffer,
  header: string | undefined,
): boolean {
  if (!header?.startsWith('sha256=')) return false;
  const given = Buffer.from(header.slice('sha256='.length), 'hex');
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const HANDLED_EVENTS = new Set([
  'installation',
  'installation_repositories',
  'repository',
  // GITHUB-CONNECT-PLAN GC1.3: the user revoked the app's authorisation.
  'github_app_authorization',
  // GC10.1: commits come in at once. The app may not be subscribed to it: every push looks at the branch anyway.
  'push',
]);
const DELIVERY_TTL_SECONDS = 24 * 60 * 60;

type Payload = Record<string, unknown>;

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** `refs/heads/<branch>` moved to a commit; null for tags and deleted branches. */
function pushed(body: Payload): GitHubWebhookJob['push'] {
  const branch = typeof body.ref === 'string' && /^refs\/heads\/(.+)$/.exec(body.ref)?.[1];
  const sha = typeof body.after === 'string' && /^[0-9a-f]{40}$/.test(body.after) && body.after;
  return branch && sha && body.deleted !== true ? { branch, sha } : null;
}

/** The fields the handler needs, from GitHub's payload. */
export function toWebhookJob(event: string, body: Payload): GitHubWebhookJob {
  const installation = body.installation as Payload | undefined;
  const account = installation?.account as Payload | undefined;
  const repository = body.repository as Payload | undefined;
  const ids = [
    num((body.requester as Payload | undefined)?.id),
    num((body.sender as Payload | undefined)?.id),
  ];
  // GC1.5: `installation_repositories` lists the repos added or removed, by action.
  const listed = body.action === 'added' ? body.repositories_added : body.repositories_removed;
  const removed = Array.isArray(listed) ? listed : [];
  return {
    event,
    action: typeof body.action === 'string' ? body.action : null,
    installationId: num(installation?.id),
    account:
      account && typeof account.login === 'string'
        ? {
            login: account.login,
            type: account.type === 'Organization' ? 'Organization' : 'User',
          }
        : null,
    userIds: ids.filter((id): id is number => id !== null),
    repositories: removed
      .map((repo) => num((repo as Payload).id))
      .filter((id): id is number => id !== null),
    repo:
      repository && num(repository.id) !== null
        ? {
            id: num(repository.id)!,
            fullName: typeof repository.full_name === 'string' ? repository.full_name : '',
            private: repository.private !== false,
          }
        : null,
    push: event === 'push' ? pushed(body) : null,
  };
}

export type WebhookOutcome = 'queued' | 'ignored' | 'duplicate' | 'bad_signature' | 'off';

/**
 * CE5.7: checks the signature, handles each `X-GitHub-Delivery` once (Redis, 24 h), and queues the event; the
 * answer goes back at once. Unknown events are ignored.
 */
@Injectable()
export class GitHubWebhookService {
  private readonly logger = new Logger('github');

  constructor(
    private readonly app: GitHubAppService,
    private readonly queue: GitHubQueue,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  async accept(input: {
    rawBody: Buffer | undefined;
    signature: string | undefined;
    event: string | undefined;
    deliveryId: string | undefined;
  }): Promise<WebhookOutcome> {
    const secret = this.app.settings?.webhookSecret;
    if (!secret) return 'off';
    if (!input.rawBody || !verifySignature(secret, input.rawBody, input.signature)) {
      this.logger.warn('github.webhook_bad_signature');
      return 'bad_signature';
    }
    if (!input.event || !HANDLED_EVENTS.has(input.event)) return 'ignored';
    const deliveryId = input.deliveryId ?? '';
    if (!/^[A-Za-z0-9-]{1,100}$/.test(deliveryId)) return 'ignored';
    const first = await this.redis.set(
      `github:delivery:${deliveryId}`,
      '1',
      'EX',
      DELIVERY_TTL_SECONDS,
      'NX',
    );
    if (first !== 'OK') return 'duplicate';
    let body: Payload;
    try {
      body = JSON.parse(input.rawBody.toString('utf8')) as Payload;
    } catch {
      return 'ignored';
    }
    await this.queue.webhook(toWebhookJob(input.event, body), deliveryId);
    return 'queued';
  }
}
