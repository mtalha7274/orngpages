import { Body, Controller, Post, Req, Res } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request, Response } from 'express';
import { Repository } from 'typeorm';
import { DeploymentEntity, ProjectEntity } from '../database/entities';
import { FormSubmissionService, liveFormRules, type FormFailure } from './form-submission.service';
import { HostResolverService } from './host-resolver.service';
import { TurnstileVerifier } from '../common/turnstile';

/** `POST /_forms/contact` on the `sites` process (B11.1): forms on our own hosts, for the live deployment's form keys
 * (the shared checks are in `FormSubmissionService`; exported copies post to `forms-api`, CE4). Registered ahead of
 * `SiteServingController`'s catch-all so its 405 doesn't shadow this route. */
@Controller('_forms')
export class FormIngestionController {
  constructor(
    private readonly hostResolver: HostResolverService,
    @InjectRepository(DeploymentEntity) private readonly deployments: Repository<DeploymentEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    private readonly forms: FormSubmissionService,
    private readonly turnstile: TurnstileVerifier,
  ) {}

  @Post('contact')
  async submit(@Req() req: Request, @Res() res: Response, @Body() rawBody: unknown): Promise<void> {
    const isUrlencoded = (req.headers['content-type'] ?? '').includes(
      'application/x-www-form-urlencoded',
    );
    const host = req.headers.host;
    const resolved = host ? await this.hostResolver.resolve(host) : null;
    if (!resolved || resolved.status !== 'PUBLISHED' || !resolved.liveDeploymentId) {
      this.fail(res, req, isUrlencoded, 404, { code: 'NOT_FOUND', message: 'Not found.' });
      return;
    }
    const project = await this.projects.findOne({ where: { id: resolved.projectId } });
    if (!project) {
      this.fail(res, req, isUrlencoded, 404, { code: 'NOT_FOUND', message: 'Not found.' });
      return;
    }

    const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    const result = await this.forms.submit({
      project,
      ip,
      userAgent: req.headers['user-agent'],
      body: rawBody,
      timeTrap: 'required',
      fields: 'declared',
      findForm: async (formKey) => {
        const deployment = await this.deployments.findOne({
          where: { id: resolved.liveDeploymentId! },
        });
        return deployment ? liveFormRules(deployment, formKey) : null;
      },
      // O32: custom domains are served without the widget (see `SiteServingController`); the honeypot, the time
      // trap, the rate limit and the link drop still apply there.
      beforeSave: async () =>
        this.hostResolver.isPlatformHost(host!) &&
        !(await this.turnstile.verify(this.readField(rawBody, 'cf-turnstile-response'), ip))
          ? { code: 'VALIDATION_FAILED', message: 'Please try the verification again.' }
          : null,
    });
    if (result.ok) {
      this.succeed(res, req, isUrlencoded);
    } else {
      this.fail(res, req, isUrlencoded, result.status, result.error);
    }
  }

  private readField(body: unknown, key: string): string | undefined {
    if (typeof body !== 'object' || body === null) {
      return undefined;
    }
    const value = (body as Record<string, unknown>)[key];
    return typeof value === 'string' ? value : undefined;
  }

  private succeed(res: Response, req: Request, isUrlencoded: boolean): void {
    if (isUrlencoded) {
      res.redirect(303, '/thank-you');
      return;
    }
    res.status(200).json({ ok: true });
  }

  private fail(
    res: Response,
    req: Request,
    isUrlencoded: boolean,
    status: number,
    body: FormFailure,
  ): void {
    if (isUrlencoded) {
      const referer = req.headers.referer ?? '/';
      const separator = referer.includes('?') ? '&' : '?';
      res.redirect(303, `${referer}${separator}form_error=${encodeURIComponent(body.code)}`);
      return;
    }
    res.status(status).json({ error: body });
  }
}
