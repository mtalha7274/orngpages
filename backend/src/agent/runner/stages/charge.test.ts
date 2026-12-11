import { describe, expect, it } from 'vitest';
import type { AgentRunEntity } from '../../../database/entities';
import type { AgentWriter } from '../../tools/ai-sdk-adapter';
import { type RunCharge, RunCharging } from './charge';

function setup(ownerName: string | null) {
  const users = { findOne: async () => ({ id: 'owner', name: ownerName }) };
  const credits = { welcomeWithheld: async () => false };
  const charging = new RunCharging(
    {} as never,
    {} as never,
    users as never,
    credits as never,
    {} as never,
  );
  const parts: { type: string; data?: Record<string, unknown>; text?: string; delta?: string }[] =
    [];
  const writer = {
    write: (part: (typeof parts)[number]) => parts.push(part),
  } as unknown as AgentWriter;
  return { charging, parts, writer };
}

const charge: RunCharge = {
  action: 'quick',
  heldMicros: 0,
  chargedMicros: 0,
  balance: 12_340_000,
  ok: false,
  free: false,
  status: 'pending',
  settled: false,
  firstBuild: false,
};

const run = (actorUserId: string | null) =>
  ({ id: 'run-1', userId: 'owner', actorUserId }) as unknown as AgentRunEntity;

const textOf = (parts: ReturnType<typeof setup>['parts']) =>
  parts.map((part) => part.delta ?? part.text ?? '').join('');
const cardOf = (parts: ReturnType<typeof setup>['parts']) =>
  parts.find((part) => part.type === 'data-card')?.data;

describe('a member out of credits (TEAMS-PLAN TM4)', () => {
  it("says to ask the owner, and hides the owner's balance", async () => {
    const { charging, parts, writer } = setup('Dana');
    await charging.writeOutOfCredits(writer, run('member'), charge);
    expect(textOf(parts)).toContain("Dana's account is out of credits");
    expect(textOf(parts)).toContain('Ask Dana to top up');
    expect(cardOf(parts)).toMatchObject({ ownerName: 'Dana', balanceMicros: 0 });
    expect(cardOf(parts)?.memberLimit).toBeUndefined();
  });

  it("names the owner's monthly limit when that refused the run", async () => {
    const { charging, parts, writer } = setup('Dana');
    await charging.writeOutOfCredits(writer, run('member'), { ...charge, memberLimit: true });
    expect(textOf(parts)).toContain('Dana set a monthly limit for your work here');
    expect(cardOf(parts)).toMatchObject({ ownerName: 'Dana', memberLimit: true });
  });

  it('says "the owner" when the owner has no name', async () => {
    const { charging, parts, writer } = setup(null);
    await charging.writeOutOfCredits(writer, run('member'), charge);
    expect(textOf(parts)).toMatch(/^The owner's account is out of credits/);
    expect(textOf(parts)).toContain('Ask the owner to top up');
  });

  it("leaves the owner's own run as it was", async () => {
    const { charging, parts, writer } = setup('Dana');
    await charging.writeOutOfCredits(writer, run('owner'), charge);
    expect(textOf(parts)).toContain("You're out of credits");
    expect(cardOf(parts)).toMatchObject({ balanceMicros: 12_340_000 });
    expect(cardOf(parts)?.ownerName).toBeUndefined();
  });

  it('a member whose run ran out partway gets the resumable card without the balance', async () => {
    const { charging, parts, writer } = setup('Dana');
    await charging.writeRanOut(writer, run('member'), charge);
    expect(cardOf(parts)).toMatchObject({ ownerName: 'Dana', balanceMicros: 0, resumable: true });
  });
});
