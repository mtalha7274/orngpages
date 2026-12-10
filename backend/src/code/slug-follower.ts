import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import type { Repository } from 'typeorm';
import { ProjectEntity } from '../database/entities';
import { followName } from '../projects/slug-follow';
import { SlugService } from '../projects/slug.service';
import { REDIS_CLIENT } from '../redis/redis.module';
import { CodeSavedHooks } from './code-saved-hooks';

/**
 * OS5 (2026-12-10): after every code save (the builder's AI, the terminal, a connected app), a new project still on
 * a placeholder address takes its name's (`followName`); site.json's name is often the first real one it gets. Here,
 * not in ProjectsModule, so the worker's saves count too.
 */
@Injectable()
export class SlugFollower implements OnModuleInit {
  private readonly slugs: SlugService;

  constructor(
    private readonly hooks: CodeSavedHooks,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @Inject(REDIS_CLIENT) redis: Redis,
  ) {
    this.slugs = new SlugService(projects, redis);
  }

  onModuleInit(): void {
    this.hooks.register(async ({ projectId }) => {
      await followName(this.projects, this.slugs, projectId);
    });
  }
}
