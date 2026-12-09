import { describe, expect, it } from 'vitest';
import { parseNewProject, parseRequirements } from './requirements-call';

describe('behavior assessment protocol', () => {
  it('retains unfamiliar requirements for an explicit capability decision', () => {
    expect(
      parseRequirements(
        JSON.stringify([
          {
            id: 'sms',
            description: 'Send SMS alerts',
            evidence: 'Text my users',
            capabilities: [],
            essential: true,
          },
        ]),
      )?.[0]?.capabilities,
    ).toEqual([]);
  });
  it('fails closed on invalid or invented capabilities', () => {
    expect(parseRequirements('A launch website would work')).toBeNull();
    expect(
      parseRequirements(
        '[{"id":"sms","description":"Text users","evidence":"SMS","capabilities":["sms"]}]',
      ),
    ).toBeNull();
    expect(parseRequirements('[]')).toEqual([]);
  });
});

describe('new project assessment', () => {
  it('reads the name, type, description and requirements', () => {
    const read = parseNewProject(
      '```json\n{"name":"Crumb & Co","type":"bakery","description":"A family bakery in Leeds.","requirements":[{"id":"r1","description":"Order cakes online","evidence":"order cakes","capabilities":["store"],"essential":true}]}\n```',
    );
    expect(read).toMatchObject({ name: 'Crumb & Co', type: 'bakery', country: null });
    expect(read.requirements?.[0]?.capabilities).toEqual(['store']);
  });
  it("reads where the business is, for the store's currency (PQ1.5)", () => {
    expect(parseNewProject('{"name":"Lahore Bakery","country":"pk"}').country).toBe('PK');
    expect(parseNewProject('{"name":"Lahore Bakery","country":"Pakistan"}').country).toBeNull();
    expect(parseNewProject('{"name":"Lahore Bakery","country":null}').country).toBeNull();
  });
  it('keeps what it can when a field is missing or broken', () => {
    const read = parseNewProject('{"name":"","type":"plumber","requirements":"none"}');
    expect(read).toMatchObject({
      name: null,
      type: 'plumber',
      description: null,
      requirements: null,
    });
    expect(parseNewProject('not json')).toMatchObject({ name: null, requirements: null });
  });
});

const requirement = (evidence: string, capabilities: string[] = []) => ({
  id: 'r1',
  description: evidence,
  evidence,
  capabilities,
  essential: true,
});

describe('the assessment put right in code (PROTOTYPE-QUALITY-PLAN PQ6.2)', () => {
  it('a way to pay is the store, never a part that cannot be built', () => {
    expect(
      parseRequirements(
        JSON.stringify([requirement('customers pay with JazzCash or cash on delivery')]),
      )?.[0]?.capabilities,
    ).toEqual(['store']);
  });

  it("drops what the owner doesn't want, and keeps what it can't place", () => {
    expect(
      parseRequirements(
        JSON.stringify([
          requirement('No online payments.'),
          requirement('Text customers when their order is ready'),
          requirement('No double bookings', ['data', 'actions']),
        ]),
      )?.map((r) => r.evidence),
    ).toEqual(['Text customers when their order is ready', 'No double bookings']);
  });

  it('a request the owner confirms is the lead form (pages), not data', () => {
    expect(
      parseRequirements(
        JSON.stringify([
          requirement('Customers send an order request for their event', ['data']),
          requirement('Members save their favourite recipes', ['data']),
        ]),
      )?.map((r) => r.capabilities),
    ).toEqual([['pages'], ['data']]);
  });
});
