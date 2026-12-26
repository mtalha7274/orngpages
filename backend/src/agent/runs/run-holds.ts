import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, LessThan, Repository } from 'typeorm';
import { AgentRunEntity, type RunStatus } from '../../database/entities';
import { Credits } from '../../edition/ports';

/** Runs that are over. `AWAITING_APPROVAL` isn't: its card is still open. */
const OVER: RunStatus[] = ['COMPLETED', 'FAILED', 'ABORTED', 'INTERRUPTED', 'CANCELLED'];
/** A run settles its own hold within seconds of ending; one still open this long after was forgotten. */
const FORGOTTEN_AFTER_MS = 60 * 60_000;
const SWEEP_LIMIT = 100;

/** The credits held for a run whose worker never settled them (it died, or the turn crashed): given back in full. */
@Injectable()
export class RunHolds {
  private readonly logger = new Logger(RunHolds.name);

  constructor(
    @InjectRepository(AgentRunEntity) private readonly runs: Repository<AgentRunEntity>,
    private readonly credits: Credits,
  ) {}

  /**
   * Settles a run at zero. Only one settlement of a run counts (`Credits.settle` leaves a settled one alone), so this
   * is safe beside a worker that turns out to be alive: whoever is first wins, and nothing is given back twice.
   */
  async release(runId: string): Promise<boolean> {
    const run = await this.runs.findOne({ where: { id: runId } });
    // Null: the worker died between taking the hold and noting it on the run.
    if (!run || (run.creditStatus !== 'pending' && run.creditStatus !== null)) {
      return false;
    }
    await this.credits.settle(run.userId, run.id, 0);
    const released = await this.runs.update(
      { id: run.id, creditStatus: run.creditStatus ?? IsNull() },
      { creditStatus: 'not_charged' },
    );
    this.logger.log(
      `agent.hold.released runId=${run.id} userId=${run.userId} status=${run.status} heldMicros=${run.heldMicros} finishedAt=${run.finishedAt?.toISOString() ?? '-'}`,
    );
    return Boolean(released.affected);
  }

  /** Holds left open by runs that ended a while ago, oldest first. Returns how many were given back. */
  async releaseForgotten(now = Date.now()): Promise<number> {
    const forgotten = await this.runs.find({
      where: {
        creditStatus: 'pending',
        status: In(OVER),
        finishedAt: LessThan(new Date(now - FORGOTTEN_AFTER_MS)),
      },
      order: { finishedAt: 'ASC' },
      take: SWEEP_LIMIT,
      select: { id: true },
    });
    let released = 0;
    for (const { id } of forgotten) {
      try {
        // eslint-disable-next-line no-await-in-loop -- one wallet at a time
        released += (await this.release(id)) ? 1 : 0;
      } catch (error) {
        this.logger.error(`agent.hold.release_failed runId=${id} ${String(error)}`);
      }
    }
    if (released > 0) {
      this.logger.warn(`agent.hold.forgotten_released count=${released}`);
    }
    return released;
  }
}
