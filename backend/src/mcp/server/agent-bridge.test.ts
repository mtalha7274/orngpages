import { ConflictException, InternalServerErrorException } from '@nestjs/common';
import { PaymentRequiredException } from '../../common/exceptions/payment-required.exception';
import { describe, expect, it } from 'vitest';
import type { ProjectEntity } from '../../database/entities';
import { agentToolContext, asToolError, fromAgentResult } from './agent-bridge';
import { McpToolError } from './mcp-error';

function caught(work: () => unknown): unknown {
  try {
    work();
  } catch (error) {
    return error;
  }
  return null;
}

describe("running our agent's tools for an outside app (MCP-FIRST-PLAN MF6)", () => {
  it('gives the agent tool the owner and project, marked as an outside call, not a run', () => {
    const project = { id: 'p1' } as ProjectEntity;
    const ctx = agentToolContext({ auth: { userId: 'u1', grantId: 'g1' } }, project);
    expect(ctx).toMatchObject({
      user: { id: 'u1' },
      project,
      runId: 'mcp:g1',
      sectionRefs: [],
      explicitPublishIntent: false,
    });
  });

  it("drops `ok` from a success and keeps the agent's fields", () => {
    expect(fromAgentResult({ ok: true, summary: 'Done', records: [1] })).toEqual({
      summary: 'Done',
      records: [1],
    });
  });

  it("turns a failure into the MCP code, keeping the agent's code as the reason", () => {
    const error = caught(() =>
      fromAgentResult({
        ok: false,
        error: { code: 'INVALID', message: 'Bad price.', hint: 'Cents.' },
      }),
    ) as McpToolError;
    expect(error).toBeInstanceOf(McpToolError);
    expect([error.code, error.message, error.hint, error.details]).toEqual([
      'BAD_INPUT',
      'Bad price.',
      'Cents.',
      { reason: 'INVALID' },
    ]);
    const store = caught(() =>
      fromAgentResult(
        {
          ok: false,
          error: { code: 'NO_STORE', message: 'No store.', hint: "add_feature('store')" },
        },
        { NO_STORE: 'Add one first.' },
      ),
    ) as McpToolError;
    expect([store.code, store.hint]).toEqual(['NOT_FOUND', 'Add one first.']);
    const unknown = caught(() =>
      fromAgentResult({ ok: false, error: { code: 'SOMETHING_NEW', message: 'No.' } }),
    ) as McpToolError;
    expect(unknown.code).toBe('EDIT_FAILED');
    const build = caught(() =>
      fromAgentResult({ ok: false, error: { code: 'BUILD_FAILED', message: 'Broken.' } }),
    ) as McpToolError;
    expect(build.code).toBe('BUILD_FAILED');
  });

  it("answers a service's refusal with its own message, and lets real failures through", async () => {
    const plan = await asToolError(() =>
      Promise.reject(
        new PaymentRequiredException({ code: 'PAYMENT_REQUIRED', message: 'Domains need a plan.' }),
      ),
    ).catch((error: unknown) => error as McpToolError);
    expect([plan.code, plan.message, plan.details]).toEqual([
      'PLAN_REQUIRED',
      'Domains need a plan.',
      { reason: 'PAYMENT_REQUIRED' },
    ]);
    const taken = await asToolError(
      () => Promise.reject(new ConflictException({ code: 'TAKEN', message: 'Taken.' })),
      'Tell the owner.',
    ).catch((error: unknown) => error as McpToolError);
    expect([taken.code, taken.hint]).toEqual(['CONFLICT', 'Tell the owner.']);
    const broken = new InternalServerErrorException();
    await expect(asToolError(() => Promise.reject(broken))).rejects.toBe(broken);
    await expect(asToolError(() => Promise.resolve(7))).resolves.toBe(7);
  });
});
