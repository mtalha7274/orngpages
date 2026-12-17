import type { ChatAttachment, TextFileUpload } from '@repo/shared/agent';
import type { QueryClient } from '@tanstack/react-query';
import { LOG_MESSAGE_MAX } from '@repo/shared/mcp';
import { uploadImage } from '@/features/assets/upload';
import { useAuthStore } from '@/features/auth/auth-store';
import { addImageAttachment, addTextAttachment, postLogMessage } from '@/features/project-log/api';
import { isApiError } from '@/lib/api/errors';
import { toast } from '@/lib/toast';
import { createNewProject } from './loaders';

const PENDING_KEY = (projectId: string) => `pending-prompt:${projectId}`;
/** The landing page's description, kept while the visitor signs up or logs in. */
const HELD_KEY = 'landing-prompt';

/** The first message, waiting for the new project's chat to send it. */
export interface PendingPrompt {
  text: string;
  attachments: ChatAttachment[];
  /** CHAT-ATTACHMENTS-PLAN FA1.5: text files attached before the project existed, sent with the first message. */
  textFiles?: TextFileUpload[];
}

/**
 * EXPERIENCE-PLAN U1.1: the landing page's prompt box, for a signed-in owner, and the new-project screen
 * (PLAN-MODE-PLAN PM6). A site is created and the description waits for the new site's chat to send it as the first
 * message (U1.2). Images attached before the project existed are uploaded to it first; one that fails is left out
 * (the owner is told) rather than holding up the build.
 */
export async function startFromPrompt(
  queryClient: QueryClient,
  text: string,
  files: File[] = [],
  textFiles: TextFileUpload[] = [],
): Promise<string> {
  const project = await createNewProject(queryClient);
  // MCP-FIRST-PLAN MF2.3: with the AI chat off, the description is the first message in the log, waiting for the
  // owner's own AI, and the builder opens on the connect card. YOUR-AI-PLAN YA1.5: its images and text files go with
  // it as the message's own files (the AI reads them, and saves the photos meant for the site).
  if (useAuthStore.getState().user?.builderChat === false) {
    await firstLogMessage(project.id, text, files, textFiles);
    return `/projects/${project.id}`;
  }
  const uploaded = await Promise.all(
    files.map(async (file): Promise<ChatAttachment | null> => {
      try {
        const asset = await uploadImage(project.id, file, 'UPLOAD');
        return asset.url
          ? { id: asset.id, url: asset.url, mimeType: asset.mimeType, name: file.name }
          : null;
      } catch {
        return null;
      }
    }),
  );
  const attachments = uploaded.filter((entry): entry is ChatAttachment => entry !== null);
  if (attachments.length < files.length) {
    toast.error("An image didn't upload, so your message was sent without it.");
  }
  try {
    sessionStorage.setItem(
      PENDING_KEY(project.id),
      JSON.stringify({ text, attachments, textFiles } satisfies PendingPrompt),
    );
  } catch {
    // Storage blocked: the owner types it again in the chat.
  }
  return `/projects/${project.id}/start`;
}

/**
 * MF2.3, YA1.5: the description as the owner's first message to their AI, with the images and text files attached
 * before the project existed. A file that doesn't upload is left out (the owner is told) rather than losing the
 * message.
 */
export async function firstLogMessage(
  projectId: string,
  text: string,
  files: readonly File[],
  textFiles: readonly TextFileUpload[],
): Promise<void> {
  const uploaded = await Promise.all([
    ...files.map((file) => addImageAttachment(projectId, file).catch(() => null)),
    ...textFiles.map((file) =>
      addTextAttachment(projectId, {
        name: file.name,
        mediaType: file.mediaType,
        text: file.text,
      }).catch(() => null),
    ),
  ]);
  const attachmentIds = uploaded.flatMap((attachment) => (attachment ? [attachment.id] : []));
  if (attachmentIds.length < uploaded.length) {
    toast.error("A file didn't upload, so your message was sent without it.");
  }
  try {
    await postLogMessage(projectId, {
      text: text.trim().slice(0, LOG_MESSAGE_MAX),
      attachmentIds,
    });
  } catch {
    toast.error("Your description didn't save. Write it to your AI in the builder.");
  }
}

/** CLONE-IMPORT-PLAN CN1.3: a first message made by another start page (the clone page), for the new project's chat
 * to send. False when storage is blocked. */
export function queuePendingPrompt(projectId: string, text: string): boolean {
  try {
    sessionStorage.setItem(
      PENDING_KEY(projectId),
      JSON.stringify({ text, attachments: [], textFiles: [] } satisfies PendingPrompt),
    );
    return true;
  } catch {
    return false;
  }
}

/** U1.4: building needs an account (each build is real AI spend), so a visitor's description waits here while
 * they sign up; opening the verification link starts it (`resumeHeldPrompt`). Logging in discards it. */
export function holdPromptForSignup(text: string): void {
  try {
    sessionStorage.setItem(HELD_KEY, text);
    sessionStorage.removeItem(HELD_NEXT_KEY);
  } catch {
    // Storage blocked: they describe it again after signing up.
  }
}

export function heldPrompt(): string | null {
  try {
    return sessionStorage.getItem(HELD_KEY);
  } catch {
    return null;
  }
}

/** Forgets the held description (and start page): after logging in (only a new account's first build starts by
 * itself), or once another tab has started it. */
export function discardHeldPrompt(): void {
  try {
    sessionStorage.removeItem(HELD_KEY);
    sessionStorage.removeItem(HELD_NEXT_KEY);
  } catch {
    // Nothing to clear.
  }
}

/** A page picked on a public page before signing up (an edition's start page), kept while the visitor signs up. */
const HELD_NEXT_KEY = 'landing-next';

/** Where a new account continues once signed in: a path on this site, instead of the held description. */
export function holdNextForSignup(path: string): void {
  try {
    sessionStorage.setItem(HELD_NEXT_KEY, path);
    sessionStorage.removeItem(HELD_KEY);
  } catch {
    // Storage blocked: they pick it again after signing up.
  }
}

/** After the verification link signs a new account in: the held page, once. Null when none was held, or it isn't a
 * path on this site. */
export function resumeHeldNext(): string | null {
  try {
    const path = sessionStorage.getItem(HELD_NEXT_KEY);
    sessionStorage.removeItem(HELD_NEXT_KEY);
    return path?.startsWith('/') && !path.startsWith('//') ? path : null;
  } catch {
    return null;
  }
}

/** After the verification link signs a new account in: starts building the held description, once. Null when nothing was held or it
 * couldn't start (e.g. the account is at its site limit; the owner is told why). */
export async function resumeHeldPrompt(queryClient: QueryClient): Promise<string | null> {
  const text = heldPrompt();
  if (!text) {
    return null;
  }
  discardHeldPrompt();
  try {
    return await startFromPrompt(queryClient, text);
  } catch (error) {
    toast.error(isApiError(error) ? error.message : "Your project didn't start. Please try again.");
    return null;
  }
}

/** The first message typed before the project existed, handed over once (then forgotten). */
export function takePendingPrompt(projectId: string): PendingPrompt | null {
  try {
    const stored = sessionStorage.getItem(PENDING_KEY(projectId));
    sessionStorage.removeItem(PENDING_KEY(projectId));
    if (!stored) {
      return null;
    }
    try {
      const parsed = JSON.parse(stored) as Partial<PendingPrompt>;
      if (typeof parsed.text === 'string') {
        return {
          text: parsed.text,
          attachments: parsed.attachments ?? [],
          textFiles: parsed.textFiles ?? [],
        };
      }
    } catch {
      // Saved as plain text by an older tab.
    }
    return { text: stored, attachments: [] };
  } catch {
    return null;
  }
}

/**
 * Where a new account goes once signed in: a description typed on the landing page waits on the connect page when the
 * account can connect its own AI (it reads it there, you 2026-12-07); otherwise it starts building, as before.
 */
export async function landingAfterSignup(queryClient: QueryClient): Promise<string> {
  if (heldPrompt() && useAuthStore.getState().user?.features.includes('mcp')) {
    return '/onboarding/connect';
  }
  return (await resumeHeldPrompt(queryClient)) ?? resumeHeldNext() ?? '/onboarding';
}
