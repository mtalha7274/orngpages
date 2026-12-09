import type { ContactDetail, ContactStatus } from '@repo/shared/contacts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, ChevronDown, Mail, MessageCircle, Phone, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { CopyButton } from '@/components/common/CopyButton';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { InlineError } from '@/components/common/InlineError';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { formatExactTime, formatRelativeTime } from '@/features/agent/format-time';
import { contactDetailQuery, updateContact } from '@/features/contacts/api';
import { ContactDrawer } from '@/features/contacts/ContactDrawer';
import { CONTACT_STATUS_LABEL, CONTACT_STATUSES } from '@/features/contacts/status';
import { useProject } from '@/features/projects/use-project';
import { queryKeys } from '@/lib/api/query-keys';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

type Field = ContactDetail['fields'][number];
const CORE = new Set(['name', 'email', 'phone', 'message']);
const valueText = (value: Field['value']) => (Array.isArray(value) ? value.join(', ') : value);

/** CLONE-IMPORT-PLAN LF3.2: a form's other answers, labelled, in the form's order. */
function FieldRows({ fields, className }: { fields: Field[]; className?: string }) {
  const rows = fields.filter((field) => !CORE.has(field.name));
  if (rows.length === 0) return null;
  return (
    <dl className={cn('flex flex-col gap-2 text-sm', className)}>
      {rows.map((field) => (
        <div key={field.name} className="flex flex-col">
          <dt className="text-xs text-muted-foreground">{field.label}</dt>
          <dd className="break-words whitespace-pre-wrap">{valueText(field.value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function activityLabel(entry: ContactDetail['activity'][number]): string {
  if (entry.type === 'submission') {
    return entry.message || entry.fields?.length ? 'Sent the form' : 'Submitted the contact form';
  }
  if (entry.type === 'status-change') {
    return `${entry.by === 'AI' ? 'The AI' : 'You'} marked them as ${CONTACT_STATUS_LABEL[entry.to].toLowerCase()}`;
  }
  return `Note: ${entry.text}`;
}

/** A phone number as wa.me wants it: digits only, with the country code. */
const whatsappLink = (phone: string) => `https://wa.me/${phone.replaceAll(/\D/g, '')}`;

/** One lead in the Leads tab: who they are, what they wrote, how to reach them, its status and notes. Where they came
 * from and the activity sit one click deeper, under Details. */
export function Component() {
  const { projectId = '', contactId = '' } = useParams();
  const project = useProject();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const contact = useQuery(contactDetailQuery(projectId, contactId));
  const [note, setNote] = useState('');
  const [writing, setWriting] = useState(false);
  const noteField = useRef<HTMLTextAreaElement>(null);
  // "Add a note" opens the field ready to type in.
  useEffect(() => {
    if (writing) noteField.current?.focus();
  }, [writing]);

  const close = () => void navigate(`/projects/${projectId}/contacts`);
  const refreshList = () =>
    queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'contacts', 'list'] });

  const update = useMutation({
    mutationFn: (change: { status?: ContactStatus; note?: string; spam?: boolean }) =>
      updateContact(projectId, contactId, change),
    onSuccess: (next) => {
      queryClient.setQueryData(queryKeys.contact(projectId, contactId), next);
      void refreshList();
    },
  });

  const setStatus = (status: ContactStatus) =>
    update.mutate(
      { status },
      { onError: () => toast.error("The status didn't change. Try again.") },
    );
  const addNote = () =>
    update.mutate(
      { note: note.trim() },
      {
        onSuccess: () => {
          setNote('');
          setWriting(false);
        },
        onError: () => toast.error("The note didn't save. Try again."),
      },
    );
  const markSpam = () =>
    update.mutate(
      { spam: true },
      {
        onSuccess: () => {
          close();
          toast('Marked as spam. Their messages arrive quietly from now on.', {
            action: {
              label: 'Undo',
              onClick: () =>
                void updateContact(projectId, contactId, { spam: false }).then(refreshList),
            },
          });
        },
        onError: () => toast.error("That didn't work. Try again."),
      },
    );

  const lead = contact.data;
  const subject = `Re: your message to ${project.name}`;
  // Where the lead came from: one click deeper, under Details.
  const cameFrom = lead
    ? [
        lead.source === 'contact-form:ai-chat' && 'From your AI chat',
        // CODE-EXPORT-PLAN CE4.5: a message from a downloaded copy on another site.
        lead.origin && `From ${lead.origin.replace(/^https?:\/\//, '')}`,
        lead.returning && 'Got in touch more than once',
      ].filter((line): line is string => Boolean(line))
    : [];

  return (
    <ContactDrawer
      open
      onOpenChange={(open) => !open && close()}
      title={
        lead?.name ||
        lead?.email ||
        lead?.phone ||
        (lead?.fields[0] ? valueText(lead.fields[0].value) : 'Lead')
      }
    >
      {contact.isPending ? (
        <FullPageSpinner />
      ) : contact.isError || !lead ? (
        <InlineError message="This lead didn't load." onRetry={() => void contact.refetch()} />
      ) : (
        <div className="flex flex-col gap-6 pb-6">
          <div className="flex flex-col gap-3">
            <p className="text-xs text-muted-foreground">
              <time dateTime={lead.createdAt} title={formatExactTime(lead.createdAt)}>
                {formatRelativeTime(lead.createdAt)}
              </time>
            </p>
            {(lead.email || lead.phone) && (
              <div className="flex flex-col gap-1 text-sm">
                {lead.email && <ContactLine icon={Mail} value={lead.email} />}
                {lead.phone && <ContactLine icon={Phone} value={lead.phone} />}
              </div>
            )}
            {lead.message && (
              <p className="rounded-2xl rounded-tl-sm bg-foreground/[0.05] px-4 py-3 text-sm whitespace-pre-wrap">
                {lead.message}
              </p>
            )}
            <FieldRows fields={lead.fields} />
            <div className="flex flex-wrap gap-2">
              {lead.email && (
                <Button asChild size="sm">
                  <a
                    href={`mailto:${lead.email}?subject=${encodeURIComponent(subject)}`}
                    onClick={() => lead.status === 'NEW' && setStatus('CONTACTED')}
                  >
                    <Mail aria-hidden />
                    Reply by email
                  </a>
                </Button>
              )}
              {lead.phone && (
                <>
                  <Button asChild size="sm" variant="outline">
                    <a
                      href={`tel:${lead.phone}`}
                      onClick={() => lead.status === 'NEW' && setStatus('CONTACTED')}
                    >
                      <Phone aria-hidden />
                      Call
                    </a>
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <a
                      href={whatsappLink(lead.phone)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => lead.status === 'NEW' && setStatus('CONTACTED')}
                    >
                      <MessageCircle aria-hidden />
                      WhatsApp
                    </a>
                  </Button>
                </>
              )}
            </div>
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-xs font-medium text-muted-foreground">Status</legend>
            <div className="grid grid-cols-4 gap-0.5 rounded-full bg-foreground/[0.05] p-0.5">
              {CONTACT_STATUSES.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={lead.status === value}
                  disabled={update.isPending}
                  onClick={() => setStatus(value)}
                  className={cn(
                    'h-7 rounded-full text-xs font-medium transition-colors',
                    lead.status === value
                      ? 'bg-card text-foreground shadow-soft'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {CONTACT_STATUS_LABEL[value]}
                </button>
              ))}
            </div>
          </fieldset>

          <section aria-labelledby="lead-notes" className="flex flex-col gap-2">
            <h3 id="lead-notes" className="text-xs font-medium text-muted-foreground">
              Notes
            </h3>
            {lead.notes && <p className="text-sm whitespace-pre-wrap">{lead.notes}</p>}
            {writing ? (
              <form
                className="flex flex-col gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (note.trim()) addNote();
                }}
              >
                <Textarea
                  ref={noteField}
                  aria-label="New note"
                  value={note}
                  rows={2}
                  maxLength={2000}
                  placeholder="Like when you called or what they need"
                  onChange={(event) => setNote(event.target.value)}
                  className="resize-none"
                />
                <div className="flex justify-end gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setNote('');
                      setWriting(false);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" disabled={update.isPending || !note.trim()}>
                    Add note
                  </Button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setWriting(true)}
                className="flex items-center gap-1.5 self-start text-[13px] text-muted-foreground transition-colors hover:text-foreground"
              >
                <Plus aria-hidden className="size-3.5" />
                Add a note
              </button>
            )}
          </section>

          <details className="group">
            <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
              Details
              <ChevronDown
                aria-hidden
                className="size-3.5 transition-transform group-open:rotate-180"
              />
            </summary>
            {cameFrom.length > 0 && (
              <p className="mt-3 text-[13px] text-muted-foreground">{cameFrom.join(' · ')}</p>
            )}
            <ul className="mt-3 flex flex-col gap-2.5 border-l border-separator pl-3">
              {lead.activity.map((entry, index) => (
                <li key={`${entry.type}-${entry.at}`} className="text-sm">
                  <p className="break-words">{activityLabel(entry)}</p>
                  {/* LF3.2: earlier submissions keep what they held. */}
                  {entry.type === 'submission' &&
                    index !== lead.activity.findIndex((item) => item.type === 'submission') &&
                    entry.fields && (
                      <FieldRows fields={entry.fields} className="my-1.5 text-[13px]" />
                    )}
                  <p className="text-xs text-muted-foreground">{formatRelativeTime(entry.at)}</p>
                </li>
              ))}
            </ul>
          </details>

          <button
            type="button"
            disabled={update.isPending}
            onClick={markSpam}
            className="flex items-center gap-1.5 self-start text-xs text-muted-foreground hover:text-destructive"
          >
            <Ban aria-hidden className="size-3.5" />
            Mark as spam
          </button>
        </div>
      )}
    </ContactDrawer>
  );
}

function ContactLine({ icon: Icon, value }: { icon: typeof Mail; value: string }) {
  return (
    <span className="flex items-center gap-2">
      <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate">{value}</span>
      <CopyButton value={value} iconOnly label={`Copy ${value}`} variant="ghost" size="icon-xs" />
    </span>
  );
}
