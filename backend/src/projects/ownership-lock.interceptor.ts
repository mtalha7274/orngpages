import {
  Injectable,
  NotFoundException,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
  type OnModuleDestroy,
} from '@nestjs/common';
import { Pool } from 'pg';
import { defer, lastValueFrom } from 'rxjs';
import { AppConfigService } from '../config/app-config.service';
import type { RequestWithProject } from '../auth/project-access.guard';
import { missingRight } from '../auth/project-access.guard';
import { ProjectAccess } from '../edition/ports';

/** Dedicated connections keep admission locks from exhausting the repositories' pool. The transfer takes
 * the exclusive project lock. Recheck after admission: a guard may have loaded the previous owner. */
@Injectable()
export class OwnershipLockInterceptor implements NestInterceptor, OnModuleDestroy {
  private readonly gates: Pool;
  constructor(
    config: AppConfigService,
    private readonly access: ProjectAccess,
  ) {
    this.gates = new Pool({
      connectionString: config.get('db').DATABASE_URL,
      max: 4,
      idleTimeoutMillis: 30_000,
    });
    this.gates.on('error', () => {
      /* A disconnected idle connection holds no locks; the next request reconnects. */
    });
  }
  async onModuleDestroy() {
    await this.gates.end();
  }
  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest<RequestWithProject>();
    if (!request.user || ['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return next.handle();
    return defer(async () => {
      const gate = await this.gates.connect();
      try {
        // Covers create/restore/publish and acceptance for the recipient's account capacity: the project owner's
        // account, which a person the project is shared with spends (TEAMS-PLAN TM1).
        await gate.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [
          `account-write:${request.project?.userId ?? request.user!.id}`,
        ]);
        if (request.project) {
          await gate.query('SELECT pg_advisory_lock_shared(hashtextextended($1, 0))', [
            `project-owner:${request.project.id}`,
          ]);
          const fresh = await this.access.grant(request.user!.id, request.project.id);
          if (!fresh) throw new NotFoundException();
          if (request.projectRight && !fresh.rights.has(request.projectRight)) {
            throw missingRight(request.projectRight);
          }
          request.project = fresh.project;
          request.projectGrant = fresh;
        }
        return await lastValueFrom(next.handle());
      } finally {
        try {
          await gate.query('SELECT pg_advisory_unlock_all()');
          gate.release();
        } catch {
          gate.release(true);
        }
      }
    });
  }
}
