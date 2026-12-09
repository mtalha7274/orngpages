import {
  Injectable,
  NotFoundException,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
  type OnModuleDestroy,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Pool } from 'pg';
import { defer, lastValueFrom } from 'rxjs';
import { DataSource } from 'typeorm';
import { AppConfigService } from '../config/app-config.service';
import { ProjectEntity } from '../database/entities';
import type { CurrentUserPayload } from '../auth/current-user.decorator';

/** Dedicated connections keep admission locks from exhausting the repositories' pool. The transfer takes
 * the exclusive project lock. Recheck after admission: a guard may have loaded the previous owner. */
@Injectable()
export class OwnershipLockInterceptor implements NestInterceptor, OnModuleDestroy {
  private readonly gates: Pool;
  constructor(
    @InjectDataSource() private readonly source: DataSource,
    config: AppConfigService,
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
    const request = context
      .switchToHttp()
      .getRequest<{ method: string; user?: CurrentUserPayload; project?: ProjectEntity }>();
    if (!request.user || ['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return next.handle();
    return defer(async () => {
      const gate = await this.gates.connect();
      try {
        // Covers create/restore/publish and acceptance for the recipient's account capacity.
        await gate.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [
          `account-write:${request.user!.id}`,
        ]);
        if (request.project) {
          await gate.query('SELECT pg_advisory_lock_shared(hashtextextended($1, 0))', [
            `project-owner:${request.project.id}`,
          ]);
          const fresh = await this.source
            .getRepository(ProjectEntity)
            .findOneBy({ id: request.project.id, userId: request.user!.id });
          if (!fresh) throw new NotFoundException();
          request.project = fresh;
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
