import type { BackendStep, NewBackendStep } from '@repo/shared/backend';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, type Repository } from 'typeorm';
import { BackendStepEntity } from '../../database/entities';
import { SiteSecretsService } from '../../secrets/site-secrets.service';
import { hideKeys } from './gate/hide';
import { ChangeRefused } from './supabase-changes.service';

export const MAX_STEPS = 30;

export function toBackendStep(row: BackendStepEntity): BackendStep {
  return {
    id: row.id,
    key: row.key,
    title: row.title,
    steps: row.steps,
    values: row.values,
    url: row.url,
    secretName: row.secretName,
    clientName: row.clientName,
    doneAt: row.doneAt?.toISOString() ?? null,
  };
}

/**
 * EXTERNAL-BACKEND-PLAN EB4: what only the owner can do, as a checklist with exact steps. A step to save a key is done
 * by saving it; the owner ticks off the others.
 */
@Injectable()
export class SupabaseStepsService {
  constructor(
    @InjectRepository(BackendStepEntity) private readonly steps: Repository<BackendStepEntity>,
    private readonly secrets: SiteSecretsService,
  ) {}

  /** The open ones first. */
  async list(projectId: string): Promise<BackendStepEntity[]> {
    await this.tickOff(projectId);
    const rows = await this.steps.find({ where: { projectId }, order: { id: 'ASC' } });
    return [...rows.filter((row) => !row.doneAt), ...rows.filter((row) => row.doneAt)];
  }

  /** Adds these, or rewrites the ones with the same key. One that says something new is open again. */
  async put(projectId: string, steps: NewBackendStep[], clientName: string | null): Promise<void> {
    for (const step of steps) {
      const said = JSON.stringify(step);
      if (hideKeys(said) !== said) {
        throw new ChangeRefused(
          `The step "${step.title}" holds a key. Leave keys out: the owner saves them on the Secrets page.`,
        );
      }
    }
    const known = await this.steps.find({ where: { projectId } });
    const added = steps.filter((step) => !known.some((row) => row.key === step.key));
    if (known.length + added.length > MAX_STEPS) {
      throw new ChangeRefused(
        `The owner's list has ${known.length} steps and holds ${MAX_STEPS}. Rewrite one instead (the same key).`,
      );
    }
    await this.steps.save(
      steps.map((step) => {
        const now = known.find((row) => row.key === step.key);
        const next = {
          title: step.title,
          steps: step.steps,
          values: step.values ?? [],
          url: step.url ?? null,
          secretName: step.secretName ?? null,
        };
        if (!now) {
          return this.steps.create({
            projectId,
            key: step.key,
            ...next,
            clientName,
            doneAt: null,
          });
        }
        const same = (Object.keys(next) as (keyof typeof next)[]).every(
          (field) => JSON.stringify(now[field]) === JSON.stringify(next[field]),
        );
        return Object.assign(now, next, { clientName, doneAt: same ? now.doneAt : null });
      }),
    );
  }

  /** False: no such step. */
  async setDone(projectId: string, id: string, done: boolean): Promise<boolean> {
    const result = await this.steps.update({ id, projectId }, { doneAt: done ? new Date() : null });
    return Boolean(result.affected);
  }

  /** We saw for ourselves that it's done. */
  async done(projectId: string, key: string): Promise<void> {
    await this.steps.update({ projectId, key, doneAt: IsNull() }, { doneAt: new Date() });
  }

  async remove(projectId: string, id: string): Promise<boolean> {
    return Boolean((await this.steps.delete({ id, projectId })).affected);
  }

  private async tickOff(projectId: string): Promise<void> {
    const open = await this.steps.find({ where: { projectId, doneAt: IsNull() } });
    const waiting = open.filter((row) => row.secretName !== null);
    if (waiting.length === 0) return;
    const saved = new Set((await this.secrets.list(projectId)).map((row) => row.name));
    const ids = waiting.filter((row) => saved.has(row.secretName!)).map((row) => row.id);
    if (ids.length > 0) await this.steps.update({ id: In(ids) }, { doneAt: new Date() });
  }
}
