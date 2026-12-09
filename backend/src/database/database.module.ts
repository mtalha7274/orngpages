import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppConfigService } from '../config/app-config.service';
import { AppConfigModule } from '../config/app-config.module';
import { ENTITIES } from './entities';

@Global()
@Module({
  imports: [
    AppConfigModule.forRoot({ requiredGroups: [] }),
    TypeOrmModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => {
        const { DATABASE_URL, DB_POOL_SIZE, DB_STATEMENT_TIMEOUT_MS } = config.get('db');
        const { NODE_ENV } = config.get('core');
        return {
          type: 'postgres' as const,
          url: DATABASE_URL,
          entities: ENTITIES,
          migrations: [`${__dirname}/migrations/*.js`],
          migrationsTableName: 'typeorm_migrations',
          // The dev preflight and production deploy run migrations once before launching the processes.
          migrationsRun: false,
          synchronize: false,
          logging: NODE_ENV === 'development' ? ['error', 'warn', 'schema'] : ['error'],
          // Logs any query slower than this instead of failing it (B1.4.1).
          maxQueryExecutionTime: 200,
          logger: 'advanced-console' as const,
          // B14.3.2: bounds this process's own connection footprint, and kills a runaway query rather than
          // holding a connection (and any row locks) forever. `extra` is passed straight through to `pg`'s
          // own `Pool` constructor.
          extra: { max: DB_POOL_SIZE, statement_timeout: DB_STATEMENT_TIMEOUT_MS },
        };
      },
    }),
  ],
})
export class DatabaseModule {}
