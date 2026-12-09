import { Body, Controller, Param, Post, Req, Res } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request, Response } from 'express';
import { Repository } from 'typeorm';
import { Public } from '../auth/public.decorator';
import { ProjectEntity } from '../database/entities';
import { FormSubmissionService, type FormFailure } from '../site-host/form-submission.service';
import { requestOrigin, returnUrl, thanksUrl, withFormError } from './form-origin';
import type { FormRefusal } from './form-refusals';
import { HeadFormsService } from './head-forms.service';
import { OutsideFormsService } from './outside-forms.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const REFUSAL_MESSAGES: Record<FormRefusal, string> = {
  SITE_DELETED: 'This form is no longer taking messages.',
  SITE_SUSPENDED: 'This form is no longer taking messages.',
  LIVE_LIMIT: 'This form is not taking messages right now.',
};

/**
 * CODE-EXPORT-PLAN CE4.1: `POST /api/v1/forms/:projectId`, where the lead forms of an exported copy post (a plain HTML
 * form, so no CORS: the kit's `LeadForm` only uses fetch on our own hosts). It doesn't depend on the project's address
 * or on publishing (CE0.11). The `api/v1` prefix is the version: a new protocol gets a new path.
 */
@Public()
@Controller('forms')
export class FormsApiController {
  constructor(
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    private readonly forms: FormSubmissionService,
    private readonly headForms: HeadFormsService,
    private readonly outside: OutsideFormsService,
  ) {}

  @Post(':projectId')
  async submit(
    @Param('projectId') projectId: string,
    @Req() req: Request,
    @Res() res: Response,
    @Body() body: unknown,
  ): Promise<void> {
    const html = (req.headers['content-type'] ?? '').includes('application/x-www-form-urlencoded');
    const project = UUID.test(projectId)
      ? await this.projects.findOne({ where: { id: projectId }, withDeleted: true })
      : null;
    if (!project) {
      this.stop(res, html, 404, { code: 'NOT_FOUND', message: 'Not found.' });
      return;
    }
    // CE4.2: only the sites the owner listed. Anything else gets a plain page here, never a redirect.
    const origin = requestOrigin(req.headers);
    if (!origin || !this.outside.isAllowedOrigin(project, origin)) {
      this.stop(res, html, 403, {
        code: 'FORM_ORIGIN_NOT_ALLOWED',
        message: "This form can't send messages from this site.",
      });
      return;
    }
    const back = returnUrl(origin, field(body, '_return'));

    // CE4.6: refused while deleted, suspended or without a live slot; the owner hears once a day.
    const refusal = await this.outside.refusal(project);
    if (refusal) {
      await this.outside.notifyRefusal(project, origin, refusal);
      this.answer(res, html, back, 403, { code: refusal, message: REFUSAL_MESSAGES[refusal] });
      return;
    }

    const result = await this.forms.submit({
      project,
      ip: req.ip ?? req.socket.remoteAddress ?? 'unknown',
      userAgent: req.headers['user-agent'],
      body,
      timeTrap: 'when-present',
      // LF1.3: an exported copy's form may have changed since; any field within the caps.
      fields: 'any',
      origin,
      findForm: (formKey) => this.headForms.find(project, formKey),
      beforeSave: async () =>
        (await this.outside.underDailyCap(project.id))
          ? null
          : {
              code: 'RATE_LIMITED',
              message: 'This form has had too many messages today. Please try again tomorrow.',
            },
    });
    if (result.ok) {
      if (html) {
        res.redirect(303, thanksUrl(origin, field(body, '_base')));
      } else {
        res.status(200).json({ ok: true });
      }
      return;
    }
    this.answer(res, html, back, result.status, result.error);
  }

  /** CE4.3: back to the page the form was on with `?form_error=`, or JSON. */
  private answer(
    res: Response,
    html: boolean,
    back: string,
    status: number,
    error: FormFailure,
  ): void {
    if (html) {
      res.redirect(303, withFormError(back, error.code));
    } else {
      res.status(status).json({ error });
    }
  }

  /** No allowed site to send the visitor back to: a plain page on our side (CE4.3). */
  private stop(res: Response, html: boolean, status: number, error: FormFailure): void {
    if (!html) {
      res.status(status).json({ error });
      return;
    }
    res
      .status(status)
      .type('html')
      .send(
        '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
          '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Message not sent</title></head>' +
          '<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 16px;line-height:1.5;color:#151412">' +
          '<h1 style="font-size:1.25rem;font-weight:600">Your message was not sent</h1>' +
          `<p>${error.message} Please contact the business another way.</p></body></html>`,
      );
  }
}

function field(body: unknown, key: string): unknown {
  return typeof body === 'object' && body !== null
    ? (body as Record<string, unknown>)[key]
    : undefined;
}
