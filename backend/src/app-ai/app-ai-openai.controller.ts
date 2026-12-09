import { Controller, Get, Logger, Post, Req, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { AI_TASK_LIMITS, parseImageDataUrl } from '@repo/shared/app';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { LlmContentPart, LlmMessage, LlmUsage } from '../ai/types';
import { Public } from '../auth/public.decorator';
import { AiKeysService } from './ai-keys.service';
import { AppAiError, CALL_TIMEOUT_MS } from './app-ai.errors';
import { AppAiService } from './app-ai.service';

/** AK0.6: the only model name the API knows. */
const MODEL = 'default';
const MAX_IMAGES = 4;

const PartSchema = z.union([
  z.object({ type: z.literal('text'), text: z.string() }).passthrough(),
  z
    .object({
      type: z.literal('image_url'),
      image_url: z.union([z.string(), z.object({ url: z.string() }).passthrough()]),
    })
    .passthrough(),
]);

const MessageSchema = z
  .object({
    role: z.enum(['system', 'developer', 'user', 'assistant']),
    content: z.union([z.string(), z.array(PartSchema), z.null()]),
  })
  .passthrough();

const BodySchema = z
  .object({
    model: z.string().optional(),
    messages: z.array(MessageSchema).min(1).max(200),
    max_tokens: z.number().int().positive().optional(),
    max_completion_tokens: z.number().int().positive().optional(),
    stream: z.boolean().optional(),
    stream_options: z.object({ include_usage: z.boolean().optional() }).passthrough().optional(),
    n: z.number().int().optional(),
  })
  .passthrough();

const ERROR_TYPES: Record<number, string> = {
  400: 'invalid_request_error',
  401: 'authentication_error',
  402: 'insufficient_quota',
  403: 'permission_error',
  404: 'not_found_error',
  429: 'rate_limit_error',
};

function bad(message: string): AppAiError {
  return new AppAiError(400, 'invalid_request', message);
}

/** AK4.2: OpenAI's messages as ours; refuses what we don't do instead of quietly ignoring it. */
export function toMessages(body: z.infer<typeof BodySchema>, maxInputChars: number): LlmMessage[] {
  for (const field of ['tools', 'functions', 'tool_choice', 'audio'] as const)
    if (body[field] !== undefined) throw bad(`${field} isn't supported by this API.`);
  if (body.n !== undefined && body.n !== 1) throw bad('Only n: 1 is supported.');
  if (body.model !== undefined && body.model !== MODEL)
    throw bad(`Unknown model "${body.model}". Use "${MODEL}" or leave model out.`);
  let chars = 0;
  let images = 0;
  const messages = body.messages.map((message): LlmMessage => {
    const role = message.role === 'developer' ? 'system' : message.role;
    if (message.content === null || typeof message.content === 'string') {
      chars += message.content?.length ?? 0;
      return { role, content: message.content ?? '' };
    }
    const parts = message.content.map((part): LlmContentPart => {
      if (part.type === 'text') {
        chars += part.text.length;
        return { type: 'text', text: part.text };
      }
      if (role !== 'user') throw bad('Images go in user messages.');
      const url = typeof part.image_url === 'string' ? part.image_url : part.image_url.url;
      images += 1;
      if (url.startsWith('data:')) {
        const image = parseImageDataUrl(url);
        if (!image) throw bad('Images must be JPEG, PNG, WebP or GIF.');
        if (image.bytes > AI_TASK_LIMITS.imageBytes) throw bad('An image is larger than 1.5 MB.');
      } else if (!/^https:\/\/[^\s]+$/.test(url)) {
        throw bad('An image is an https URL or a data: URL.');
      }
      return { type: 'image', url };
    });
    return { role, content: parts };
  });
  if (images > MAX_IMAGES) throw bad(`At most ${MAX_IMAGES} images in one call.`);
  if (chars > maxInputChars)
    throw bad(`The messages are longer than ${maxInputChars} characters together.`);
  return messages;
}

function usageBody(usage: LlmUsage) {
  return {
    prompt_tokens: usage.inputTokens,
    completion_tokens: usage.outputTokens,
    total_tokens: usage.inputTokens + usage.outputTokens,
  };
}

/**
 * AI-KEYS-PLAN AK4: OpenAI-compatible chat completions for an owner's secret keys (`baseURL: {API_URL}/api/v1/ai`), so
 * any OpenAI SDK works. Server-to-server only (AK4.4). Answers and errors in OpenAI's shapes.
 */
@Public()
// AK4: limited per key instead (AI_APP_KEY_RPM): many callers share one address (Zapier, Make).
@SkipThrottle()
@Controller('ai')
export class AppAiOpenAiController {
  private readonly logger = new Logger(AppAiOpenAiController.name);

  constructor(
    private readonly ai: AppAiService,
    private readonly keys: AiKeysService,
  ) {}

  @Get('models')
  async models(@Req() req: Request, @Res() res: Response): Promise<void> {
    try {
      await this.caller(req);
      res.json({
        object: 'list',
        data: [{ id: MODEL, object: 'model', created: 1_767_225_600, owned_by: 'orngpages' }],
      });
    } catch (error) {
      this.fail(res, error);
    }
  }

  @Post('chat/completions')
  async completions(@Req() req: Request, @Res() res: Response): Promise<void> {
    let streaming = false;
    try {
      const { project, key } = await this.caller(req);
      const parsed = BodySchema.safeParse(req.body);
      if (!parsed.success)
        throw bad(
          `Invalid request: ${parsed.error.issues
            .slice(0, 3)
            .map((issue) => `${issue.path.join('.') || 'body'} ${issue.message}`)
            .join('; ')}`,
        );
      const body = parsed.data;
      const limits = this.ai.limits;
      const messages = toMessages(body, limits.maxInputChars);
      await this.ai.check(project, key);
      const maxTokens = Math.min(
        body.max_completion_tokens ?? body.max_tokens ?? limits.maxOutputTokens,
        limits.maxOutputTokens,
      );
      // AK4.5: a caller who leaves doesn't stop the model: the rest is drained and the real usage charged.
      let gone = false;
      res.on('close', () => {
        if (!res.writableEnded) gone = true;
      });
      const write = (text: string) => {
        if (!gone) res.write(text);
      };
      const call = {
        project,
        key,
        messages,
        maxTokens,
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      };
      const id = `chatcmpl-${randomUUID().replaceAll('-', '')}`;
      const created = Math.floor(Date.now() / 1000);
      if (!body.stream) {
        const { output, usage, finishReason } = await this.ai.complete(call);
        res.status(200).json({
          id,
          object: 'chat.completion',
          created,
          model: MODEL,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: output },
              finish_reason: finishReason === 'length' ? 'length' : 'stop',
            },
          ],
          usage: usageBody(usage),
        });
        return;
      }
      const chunk = (delta: object, finish: string | null, extra: object = {}) =>
        `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: MODEL, choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`;
      const stream = this.ai.stream(call);
      // The first piece decides the status: an error before any text is a plain JSON error.
      let next = await stream.next();
      streaming = true;
      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      write(chunk({ role: 'assistant', content: '' }, null));
      while (!next.done) {
        write(chunk({ content: next.value }, null));
        // eslint-disable-next-line no-await-in-loop -- a stream's pieces come one after another
        next = await stream.next();
      }
      write(chunk({}, 'stop'));
      if (body.stream_options?.include_usage) {
        write(
          `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: MODEL, choices: [], usage: usageBody(next.value) })}\n\n`,
        );
      }
      write('data: [DONE]\n\n');
      res.end();
    } catch (error) {
      if (streaming) {
        // Mid-stream: OpenAI's clients read an error event, then the stream ends.
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify(this.errorBody(error).body)}\n\n`);
          res.end();
        }
        return;
      }
      this.fail(res, error);
    }
  }

  /** AK4.1, AK4.4: a live secret key, from a server, on a project with AI on. */
  private async caller(req: Request) {
    if (!this.ai.enabled) throw new AppAiError(404, 'ai_disabled', 'Not found.');
    if (req.headers.origin)
      throw new AppAiError(
        403,
        'browser_origin',
        'Use this key from a server, never in a browser. Inside an OrngPages site, use useAI.',
      );
    const raw = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const key = raw ? await this.keys.authenticate(raw) : null;
    if (!key)
      throw new AppAiError(
        401,
        'invalid_key',
        'This key is wrong or was revoked. Make a new one in the project’s AI tab.',
      );
    const project = await this.ai.project(key.projectId);
    return { project, key };
  }

  private errorBody(error: unknown): { status: number; body: object; retryAfter?: number } {
    if (error instanceof AppAiError) {
      return {
        status: error.status,
        retryAfter: error.retryAfter,
        body: {
          error: {
            message: error.message,
            type: ERROR_TYPES[error.status] ?? 'api_error',
            code: error.code,
            param: null,
          },
        },
      };
    }
    return {
      status: 500,
      body: {
        error: { message: 'Something went wrong.', type: 'api_error', code: null, param: null },
      },
    };
  }

  private fail(res: Response, error: unknown): void {
    const { status, body, retryAfter } = this.errorBody(error);
    if (status >= 500 && !(error instanceof AppAiError)) {
      // An unexpected error: the global filter never sees it here, so say it.
      this.logger.error(
        `ai_app.openai_error ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
      );
    }
    if (retryAfter) res.setHeader('Retry-After', String(retryAfter));
    res.status(status).json(body);
  }
}
