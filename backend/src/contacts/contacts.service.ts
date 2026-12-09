import type {
  ContactDetail,
  ContactField,
  ContactForms,
  ContactList,
  ContactStatus,
  ContactTable,
  UpdateContact,
} from '@repo/shared/contacts';
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, Repository } from 'typeorm';
import { lockProject } from '../database/lock-project';
import { withTx } from '../database/with-tx';
import { ContactActivityEntity, ContactEntity, type ProjectEntity } from '../database/entities';
import { toContactDetailResponse, toContactResponse } from './contact-mapper';

export interface LeadSubmission {
  formKey: string;
  name: string;
  email: string | null;
  phone: string | null;
  message: string | null;
  /** CLONE-IMPORT-PLAN LF1.1: every answer, in the form's order. */
  fields?: ContactField[];
  /** CODE-EXPORT-PLAN CE4.5: set when the message came from an exported copy of the site. */
  origin?: string | null;
}

const PAGE_SIZE = 20;
/** LF3.3: the most leads one form's table holds (the newest). */
const TABLE_ROWS = 2000;

/** A lead from before LF1 has its four columns only: the table shows them as fields. */
function fieldsOf(contact: ContactEntity): ContactField[] {
  if (contact.fields?.length) {
    return contact.fields;
  }
  const core: [string, string, string | null][] = [
    ['name', 'Name', contact.name],
    ['email', 'Email', contact.email],
    ['phone', 'Phone', contact.phone],
    ['message', 'Message', contact.message],
  ];
  return core.flatMap(([name, label, value]) => (value ? [{ name, label, value }] : []));
}

const stampIn = (timeZone: string) =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(
    new Date(),
  );

/** "Oct 17, 2026, 9:30 AM" in the owner's time zone (UTC when theirs isn't one Intl knows). */
function noteStamp(timezone: string | undefined): string {
  try {
    return stampIn(timezone ?? 'UTC');
  } catch {
    return stampIn('UTC');
  }
}

/**
 * Leads: the people who filled in a site's contact form (`POST /_forms/contact`), kept for the Leads tab. Restored
 * 2026-10-17 after the tab was removed by mistake; the AI reply drafts, auto-replies and review requests that came
 * with it stay out. No controller and no `AuthModule` here: the public `sites` process uses this too (see
 * `ContactsApiModule`).
 */
@Injectable()
export class ContactsService {
  constructor(
    @InjectRepository(ContactEntity) private readonly contacts: Repository<ContactEntity>,
    @InjectRepository(ContactActivityEntity)
    private readonly activities: Repository<ContactActivityEntity>,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /** One lead per person (by email or phone): a returning visitor's message joins their lead. */
  async ingest(
    project: ProjectEntity,
    input: LeadSubmission,
  ): Promise<{ contactId: string; returning: boolean; spam: boolean }> {
    return withTx(this.dataSource, async (manager) => {
      // Two near-simultaneous messages from the same person must not make two leads.
      await lockProject(manager, project.id);
      const contactRepo = manager.getRepository(ContactEntity);
      const activityRepo = manager.getRepository(ContactActivityEntity);
      // LF0.2: a lead with neither (only other answers) is its own lead.
      const existing =
        input.email || input.phone
          ? await contactRepo.findOne({
              where: [
                ...(input.email ? [{ projectId: project.id, email: input.email }] : []),
                ...(input.phone ? [{ projectId: project.id, phone: input.phone }] : []),
              ],
            })
          : null;
      const fields = input.fields?.length ? input.fields : null;
      const now = new Date();
      let contactId: string;
      if (existing) {
        await contactRepo.update(existing.id, {
          name: existing.name ?? (input.name || null),
          email: existing.email ?? input.email,
          phone: existing.phone ?? input.phone,
          message: input.message || existing.message,
          fields: fields ?? existing.fields,
          formKey: input.formKey,
          lastSubmissionAt: now,
          submissionCount: existing.submissionCount + 1,
          ...(input.origin ? { origin: input.origin } : {}),
        });
        contactId = existing.id;
      } else {
        const created = await contactRepo.save(
          contactRepo.create({
            projectId: project.id,
            name: input.name || null,
            email: input.email,
            phone: input.phone,
            message: input.message,
            fields,
            formKey: input.formKey,
            source: `contact-form:${input.formKey}`,
            origin: input.origin ?? null,
            status: 'NEW',
            lastSubmissionAt: now,
            submissionCount: 1,
          }),
        );
        contactId = created.id;
      }
      await activityRepo.save(
        activityRepo.create({
          contactId,
          type: 'SUBMISSION',
          actor: 'VISITOR',
          data: {
            message: input.message,
            formKey: input.formKey,
            ...(fields ? { fields } : {}),
            ...(input.origin ? { origin: input.origin } : {}),
          },
        }),
      );
      // CAPABILITIES-PLAN CB18: a lead turns Leads on, so the panel never hides one that arrived.
      await manager.query(
        `UPDATE projects SET capabilities = capabilities || ARRAY['leads'] WHERE id = $1 AND NOT ('leads' = ANY(capabilities))`,
        [project.id],
      );
      return { contactId, returning: Boolean(existing), spam: Boolean(existing?.spamAt) };
    });
  }

  /** `GET /projects/:projectId/contacts`: newest first, spam left out, with counts per status for the filters. */
  async list(
    projectId: string,
    filters: { status?: ContactStatus[]; q?: string; form?: string },
    cursor: string | null,
  ): Promise<ContactList> {
    const qb = this.contacts
      .createQueryBuilder('contact')
      .where('contact.projectId = :projectId', { projectId })
      .andWhere('contact.spamAt IS NULL');
    if (filters.form) {
      qb.andWhere('contact.formKey = :form', { form: filters.form });
    }
    if (filters.q) {
      qb.andWhere(
        '(contact.name ILIKE :q OR contact.email ILIKE :q OR contact.phone ILIKE :q OR contact.message ILIKE :q OR contact.fields::text ILIKE :q)',
        { q: `%${filters.q.replaceAll(/[%_\\]/g, (char) => `\\${char}`)}%` },
      );
    }
    const countRows = await qb
      .clone()
      .select('contact.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy('contact.status')
      .getRawMany<{ status: ContactStatus; count: string }>();
    // The schema's record needs every status present.
    const statusCounts: Record<ContactStatus, number> = {
      NEW: 0,
      CONTACTED: 0,
      BOOKED: 0,
      LOST: 0,
    };
    for (const row of countRows) statusCounts[row.status] = Number(row.count);
    const total = countRows.reduce((sum, row) => sum + Number(row.count), 0);

    if (filters.status?.length) {
      qb.andWhere('contact.status IN (:...statuses)', { statuses: filters.status });
    }
    if (cursor) {
      qb.andWhere('contact.id < :cursor', { cursor });
    }
    const rows = await qb
      .orderBy('contact.id', 'DESC')
      .take(PAGE_SIZE + 1)
      .getMany();
    const page = rows.slice(0, PAGE_SIZE);
    return {
      items: page.map((row) => toContactResponse(row)),
      nextCursor: rows.length > PAGE_SIZE ? (page.at(-1)?.id ?? null) : null,
      total,
      statusCounts,
    };
  }

  /** LF3.1: the forms the leads came through, most used first, for the form filter. */
  async forms(projectId: string): Promise<ContactForms> {
    const rows = await this.contacts
      .createQueryBuilder('contact')
      .select('contact.formKey', 'formKey')
      .addSelect('COUNT(*)', 'count')
      .where('contact.projectId = :projectId', { projectId })
      .andWhere('contact.spamAt IS NULL')
      .andWhere('contact.formKey IS NOT NULL')
      .groupBy('contact.formKey')
      .orderBy('count', 'DESC')
      .getRawMany<{ formKey: string; count: string }>();
    return { forms: rows.map((row) => ({ formKey: row.formKey, count: Number(row.count) })) };
  }

  /** LF3.3: one form's leads, newest first, a column per field in the order the latest submissions had them. */
  async table(projectId: string, formKey: string): Promise<ContactTable> {
    const rows = await this.contacts.find({
      where: { projectId, formKey, spamAt: IsNull() },
      order: { createdAt: 'DESC' },
      take: TABLE_ROWS + 1,
    });
    const page = rows.slice(0, TABLE_ROWS);
    const columns = new Map<string, string>();
    const values = page.map((row) => {
      const fields = fieldsOf(row);
      for (const field of fields) {
        if (!columns.has(field.name)) columns.set(field.name, field.label);
      }
      return Object.fromEntries(fields.map((field) => [field.name, field.value]));
    });
    return {
      formKey,
      columns: [...columns].map(([name, label]) => ({ name, label })),
      rows: page.map((row, index) => ({
        id: row.id,
        status: row.status,
        createdAt: row.createdAt.toISOString(),
        values: values[index]!,
      })),
      truncated: rows.length > TABLE_ROWS,
    };
  }

  async detail(projectId: string, contactId: string): Promise<ContactDetail> {
    const contact = await this.find(projectId, contactId);
    const activities = await this.activities.find({
      where: { contactId },
      order: { createdAt: 'DESC' },
    });
    return toContactDetailResponse(contact, activities);
  }

  /** The owner's status change, note or spam mark, each kept in the lead's activity. */
  async update(
    projectId: string,
    contactId: string,
    change: UpdateContact,
  ): Promise<ContactDetail> {
    const contact = await this.find(projectId, contactId);
    await withTx(this.dataSource, async (manager) => {
      const contactRepo = manager.getRepository(ContactEntity);
      const activityRepo = manager.getRepository(ContactActivityEntity);
      if (change.status && change.status !== contact.status) {
        await contactRepo.update(contact.id, { status: change.status });
        await activityRepo.save(
          activityRepo.create({
            contactId,
            type: 'STATUS_CHANGED',
            actor: 'OWNER',
            data: { from: contact.status, to: change.status },
          }),
        );
      }
      if (change.note) {
        const stamp = noteStamp(change.timezone);
        const line = `[${stamp}] ${change.note}`;
        await contactRepo.update(contact.id, {
          notes: contact.notes ? `${contact.notes}\n${line}` : line,
        });
        await activityRepo.save(
          activityRepo.create({
            contactId,
            type: 'NOTE_ADDED',
            actor: 'OWNER',
            data: { text: change.note },
          }),
        );
      }
      if (change.spam !== undefined) {
        await contactRepo.update(contact.id, { spamAt: change.spam ? new Date() : null });
      }
    });
    return this.detail(projectId, contactId);
  }

  private async find(projectId: string, contactId: string): Promise<ContactEntity> {
    const contact = await this.contacts.findOne({ where: { id: contactId, projectId } });
    if (!contact) throw new NotFoundException('Lead not found');
    return contact;
  }
}
