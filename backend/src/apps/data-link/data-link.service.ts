import {
  type DataHomeDto,
  type DataLinkResult,
  DATA_LINK_PATHS,
  isDataLinkPath,
  MAX_LINKED_PROJECTS,
} from '@repo/shared/app';
import type { ProjectPart } from '@repo/shared';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { CodeSavedHooks, type CodeSavedEvent } from '../../code/code-saved-hooks';
import { CodeStoreService } from '../../code/code-store.service';
import { EventBus } from '../../events/event-bus.service';
import { BuiltInBackendPolicy } from '../../platform/built-in-backend.policy';
import { ProjectLogService } from '../../project-log/project-log.service';
import { AppDbService, forgetDataHomes } from '../app-db.service';

interface Row {
  id: string;
  name: string;
  userId: string;
  dataHomeId: string | null;
  capabilities: string[];
}

/** A link that ended: the project that used the data, and its home. */
export interface EndedLink {
  guestId: string;
  homeId: string;
  guestName: string;
  homeName: string;
  userId: string;
}

/** SHARED-DATA-PLAN SD10: sharing goes with our own database (you, 2026-12-23). */
export const SHARING_OFF =
  'Sharing data between projects is part of the built-in database, which is off. Connect both projects to the same Supabase project instead.';

const STORE_PIECE_RE = /<(?:AddToCart|Cart|CartButton|Checkout|OrderStatus)\b/;
const PARTS: ProjectPart[] = ['code', 'records', 'capabilities', 'settings'];
const ref = (row: Pick<Row, 'id' | 'name'>) => ({ id: row.id, name: row.name });

/**
 * SHARED-DATA-PLAN SD1.3: one project uses another's data (its "data home"): the same records, visitor accounts,
 * files and live updates, on two sites. Same account only (SD0.3), no chains, at most `MAX_LINKED_PROJECTS` per home.
 * Linking copies the home's data setup into the linked project as one saved change; if its pages don't build with it,
 * the link is undone. After every save in a home that changes its setup, the change is copied to each linked project
 * (the code store saves a linked project's own changes in the home first, SD2).
 */
@Injectable()
export class DataLinkService implements OnModuleInit {
  private readonly logger = new Logger(DataLinkService.name);
  /** Copies to linked projects still running (they never hold up the home's save); tests wait on them. */
  private readonly copies = new Set<Promise<void>>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly code: CodeStoreService,
    private readonly hooks: CodeSavedHooks,
    private readonly appDb: AppDbService,
    private readonly log: ProjectLogService,
    private readonly events: EventBus,
    private readonly builtIn: BuiltInBackendPolicy,
  ) {}

  onModuleInit(): void {
    this.hooks.register((event) => this.afterSave(event));
  }

  /** Where this project's data lives, what uses it, and what it could use instead. */
  async state(userId: string, projectId: string): Promise<DataHomeDto> {
    const rows = await this.dataSource.query<(Row & { hasSchema: boolean; guests: number })[]>(
      `SELECT p.id, p.name, p."userId", p."dataHomeId", p.capabilities,
              EXISTS (SELECT 1 FROM project_files f WHERE f."projectId" = p.id AND f.path = 'app/schema.json') AS "hasSchema",
              (SELECT count(*)::int FROM projects g WHERE g."dataHomeId" = p.id AND g."userId" = p."userId" AND g."deletedAt" IS NULL) AS guests
         FROM projects p WHERE p."userId" = $1 AND p."deletedAt" IS NULL ORDER BY p."createdAt" DESC`,
      [userId],
    );
    const self = rows.find((row) => row.id === projectId);
    if (!self) throw new NotFoundException();
    const home = self.dataHomeId ? rows.find((row) => row.id === self.dataHomeId) : undefined;
    const linked = rows.filter((row) => row.dataHomeId === projectId);
    const blocked =
      linked.length > 0
        ? "Other projects use this project's data, so it keeps its own."
        : self.capabilities.includes('store')
          ? 'This project has a store, which keeps its own data.'
          : null;
    const candidates =
      blocked || home
        ? []
        : rows.filter(
            (row) =>
              row.id !== projectId &&
              !row.dataHomeId &&
              row.hasSchema &&
              row.guests < MAX_LINKED_PROJECTS,
          );
    return {
      home: home ? ref(home) : null,
      linked: linked.map(ref),
      candidates: candidates.map(ref),
      blocked,
      offered: await this.builtIn.enabledForUserId(userId),
    };
  }

  /** Makes `projectId` use `homeId`'s data. */
  async link(userId: string, projectId: string, homeId: string): Promise<DataLinkResult> {
    if (projectId === homeId) {
      throw new UnprocessableEntityException("A project can't use its own data as another's.");
    }
    if (!(await this.builtIn.enabledForUserId(userId))) throw new ConflictException(SHARING_OFF);
    await this.code.ensureCode(projectId);
    await this.code.ensureCode(homeId);
    const before = await this.code.readFiles(projectId);
    const pair = await this.dataSource.transaction(async (manager) => {
      // Both rows locked, in a fixed order, so two links made at once can't make a chain.
      const locked = await manager.query<Row[]>(
        `SELECT id, name, "userId", "dataHomeId", capabilities FROM projects
          WHERE id = ANY($1::uuid[]) AND "deletedAt" IS NULL ORDER BY id FOR UPDATE`,
        [[projectId, homeId]],
      );
      const guest = locked.find((row) => row.id === projectId);
      const home = locked.find((row) => row.id === homeId);
      if (!guest || guest.userId !== userId) throw new NotFoundException();
      if (!home || home.userId !== userId) {
        throw new NotFoundException('That project is not in your account.');
      }
      if (guest.dataHomeId === homeId) return { guest, home, already: true };
      await this.assertCanLink(manager, guest, home, before);
      await manager.query(`UPDATE projects SET "dataHomeId" = $2 WHERE id = $1`, [
        projectId,
        homeId,
      ]);
      return { guest, home, already: false };
    });
    forgetDataHomes(projectId, homeId);
    if (pair.already) {
      return { ...(await this.state(userId, projectId)), replaced: [], hiddenRecords: 0 };
    }
    const copied = await this.code.applyEdits(projectId, userId, [], {
      source: 'MIGRATION',
      summary: `Now uses the data of ${pair.home.name}`,
    });
    if (!copied.ok && copied.code !== 'NOTHING_CHANGED') {
      await this.dataSource.query(
        `UPDATE projects SET "dataHomeId" = NULL WHERE id = $1 AND "dataHomeId" = $2`,
        [projectId, homeId],
      );
      forgetDataHomes(projectId, homeId);
      const reasons = copied.diagnostics
        .slice(0, 5)
        .map((d) => `${d.file ?? ''}${d.file ? ': ' : ''}${d.message}`)
        .join('\n');
      throw new UnprocessableEntityException(
        `This project's pages don't work with ${pair.home.name}'s data, so it still uses its own. ${copied.message}${reasons ? `\n${reasons}` : ''}`,
      );
    }
    const replaced = DATA_LINK_PATHS.filter(
      (path) => before.has(path) && copied.ok && copied.paths.includes(path),
    );
    const hiddenRecords = await this.appDb.withAppScope(projectId, 'live', async (scope) => {
      const [row] = await scope.manager.query<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM app_records WHERE "projectId" = $1 AND env = 'live' AND "deletedAt" IS NULL`,
        [projectId],
      );
      return row?.n ?? 0;
    });
    await this.note(
      { id: projectId, userId },
      `This project now uses the data of ${pair.home.name}: its records, visitor accounts and files. Changes to the data setup made here are saved in ${pair.home.name} too.${hiddenRecords > 0 ? ` Its own ${hiddenRecords} record${hiddenRecords === 1 ? '' : 's'} are kept, hidden until it uses its own data again.` : ''}`,
    );
    await this.note(
      { id: homeId, userId },
      `${pair.guest.name} now uses this project's data: its records, visitor accounts and files.`,
    );
    await this.announce(userId, [projectId, homeId]);
    this.logger.log(`data_link.linked projectId=${projectId} homeId=${homeId}`);
    return { ...(await this.state(userId, projectId)), replaced, hiddenRecords };
  }

  /** `projectId` goes back to its own data; it keeps its copy of the setup. */
  async unlink(userId: string, projectId: string): Promise<DataHomeDto> {
    const [row] = await this.dataSource.query<{ homeId: string | null; name: string }[]>(
      `SELECT "dataHomeId" AS "homeId", name FROM projects WHERE id = $1 AND "userId" = $2 AND "deletedAt" IS NULL`,
      [projectId, userId],
    );
    if (!row) throw new NotFoundException();
    if (!row.homeId) return this.state(userId, projectId);
    const ended = await this.dataSource.transaction((manager) =>
      DataLinkService.endLinksInTx(manager, projectId, 'guest'),
    );
    await this.announceEnded(ended, 'stopped');
    return this.state(userId, projectId);
  }

  /**
   * Ends links in a caller's transaction: the project's own (`guest`), the ones using it (`home`), or both. For a move
   * to another account and a delete. Call `announceEnded` after the transaction commits.
   */
  static async endLinksInTx(
    manager: EntityManager,
    projectId: string,
    side: 'guest' | 'home' | 'both' = 'both',
  ): Promise<EndedLink[]> {
    const where =
      side === 'guest'
        ? 'g.id = $1'
        : side === 'home'
          ? 'g."dataHomeId" = $1'
          : '(g.id = $1 OR g."dataHomeId" = $1)';
    const rows = await manager.query<EndedLink[]>(
      `SELECT g.id AS "guestId", h.id AS "homeId", g.name AS "guestName", h.name AS "homeName", g."userId"
         FROM projects g JOIN projects h ON h.id = g."dataHomeId" WHERE ${where} FOR UPDATE OF g`,
      [projectId],
    );
    if (rows.length > 0) {
      await manager.query(`UPDATE projects SET "dataHomeId" = NULL WHERE id = ANY($1::uuid[])`, [
        rows.map((row) => row.guestId),
      ]);
    }
    forgetDataHomes(projectId, ...rows.flatMap((row) => [row.guestId, row.homeId]));
    return rows;
  }

  /** Tells both projects of each ended link, and their open screens. Never throws. */
  async announceEnded(
    ended: readonly EndedLink[],
    reason: 'stopped' | 'moved' | 'deleted',
    movedOrDeletedId?: string,
  ): Promise<void> {
    for (const link of ended) {
      forgetDataHomes(link.guestId, link.homeId);
      const why =
        reason === 'stopped'
          ? ''
          : link.homeId === movedOrDeletedId
            ? reason === 'moved'
              ? ` ${link.homeName} moved to another account.`
              : ` ${link.homeName} was deleted.`
            : reason === 'moved'
              ? ' This project moved to another account.'
              : '';
      try {
        // A project that moved or was deleted hears nothing more: its old log is gone or no longer this owner's.
        if (!(reason !== 'stopped' && link.guestId === movedOrDeletedId)) {
          // eslint-disable-next-line no-await-in-loop -- one or a few links
          await this.note(
            { id: link.guestId, userId: link.userId },
            `This project uses its own data again, no longer ${link.homeName}'s.${why} It keeps its copy of the data setup; any records it had before come back.`,
          );
        }
        if (!(reason !== 'stopped' && link.homeId === movedOrDeletedId)) {
          // eslint-disable-next-line no-await-in-loop -- one or a few links
          await this.note(
            { id: link.homeId, userId: link.userId },
            `${link.guestName} no longer uses this project's data.${why}`,
          );
        }
        // eslint-disable-next-line no-await-in-loop -- one or a few links
        await this.announce(link.userId, [link.guestId, link.homeId]);
      } catch (error) {
        this.logger.warn(`data_link.announce_failed guestId=${link.guestId} ${String(error)}`);
      }
      this.logger.log(
        `data_link.ended guestId=${link.guestId} homeId=${link.homeId} reason=${reason}`,
      );
    }
  }

  /** Waits for copies to linked projects still running (tests, and a clean shutdown). */
  async idle(): Promise<void> {
    while (this.copies.size > 0) {
      // eslint-disable-next-line no-await-in-loop -- until every copy settled
      await Promise.allSettled(this.copies);
    }
  }

  private async assertCanLink(
    manager: EntityManager,
    guest: Row,
    home: Row,
    files: ReadonlyMap<string, string>,
  ): Promise<void> {
    if (guest.dataHomeId) {
      throw new ConflictException(
        "This project already uses another project's data. Stop that first, in Settings, Data.",
      );
    }
    if (home.dataHomeId) {
      throw new ConflictException(
        `${home.name} uses another project's data itself. Use that project's data instead.`,
      );
    }
    const [counts] = await manager.query<{ guests: number; homeGuests: number }[]>(
      `SELECT (SELECT count(*)::int FROM projects WHERE "dataHomeId" = $1 AND "deletedAt" IS NULL) AS guests,
              (SELECT count(*)::int FROM projects WHERE "dataHomeId" = $2 AND "deletedAt" IS NULL) AS "homeGuests"`,
      [guest.id, home.id],
    );
    if ((counts?.guests ?? 0) > 0) {
      throw new ConflictException(
        "Other projects use this project's data, so it can't use another's.",
      );
    }
    if ((counts?.homeGuests ?? 0) >= MAX_LINKED_PROJECTS) {
      throw new ConflictException(
        `${home.name} already shares its data with ${MAX_LINKED_PROJECTS} projects, the most it can.`,
      );
    }
    const [schema] = await manager.query<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM project_files WHERE "projectId" = $1 AND path = 'app/schema.json'`,
      [home.id],
    );
    if (!schema?.n) {
      throw new UnprocessableEntityException(
        `${home.name} has no data yet. Add a list there first (Database), then use its data here.`,
      );
    }
    const store = [...files].some(
      ([path, content]) => /^src\/.*\.[jt]sx?$/.test(path) && STORE_PIECE_RE.test(content),
    );
    if (guest.capabilities.includes('store') || store) {
      throw new UnprocessableEntityException(
        'This project has a store, which keeps its own data. The shop stays with the project whose data it is.',
      );
    }
  }

  /** SD2: a home's save that changed its data setup is copied to each project using its data. */
  private async afterSave(event: CodeSavedEvent): Promise<void> {
    const guests = await this.dataSource.query<{ id: string; name: string; home: string }[]>(
      `SELECT g.id, g.name, h.name AS home FROM projects g JOIN projects h ON h.id = g."dataHomeId"
        WHERE g."dataHomeId" = $1 AND g."userId" = h."userId" AND g."deletedAt" IS NULL`,
      [event.projectId],
    );
    if (guests.length === 0) return;
    const [version] = await this.dataSource.query<{ files: { path: string }[] }[]>(
      `SELECT files FROM code_versions WHERE id = $1`,
      [event.versionId],
    );
    if (!version?.files.some((change) => isDataLinkPath(change.path))) return;
    for (const guest of guests) {
      // Never awaited here: the home's save is done, and a linked project may be saving (and waiting on the home).
      const copy = this.copyTo(guest, event.ownerId).finally(() => this.copies.delete(copy));
      this.copies.add(copy);
    }
  }

  private async copyTo(guest: { id: string; name: string; home: string }, ownerId: string) {
    try {
      const result = await this.code.applyEdits(guest.id, ownerId, [], {
        source: 'MIGRATION',
        summary: `Data setup updated from ${guest.home}`,
      });
      if (result.ok) {
        await this.announce(ownerId, [guest.id]);
        return;
      }
      if (result.code === 'NOTHING_CHANGED') return;
      const reasons = result.diagnostics
        .slice(0, 3)
        .map((d) => `${d.file ?? ''}${d.file ? ': ' : ''}${d.message}`)
        .join('; ');
      await this.note(
        { id: guest.id, userId: ownerId },
        `${guest.home} changed its data setup, and some pages here don't work with it yet: ${reasons || result.message} Ask your AI to update them; the next change saved here brings the new setup in.`,
      );
    } catch (error) {
      this.logger.warn(`data_link.copy_failed guestId=${guest.id} ${String(error)}`);
    }
  }

  private async note(project: { id: string; userId: string }, text: string): Promise<void> {
    await this.log.append(project, { author: 'SYSTEM', kind: 'MESSAGE', text });
  }

  private async announce(userId: string, projectIds: string[]): Promise<void> {
    await Promise.all(
      projectIds.map((projectId) =>
        this.events.publishProject(
          { id: projectId, userId },
          { type: 'project.changed', projectId, parts: PARTS },
        ),
      ),
    );
  }
}
