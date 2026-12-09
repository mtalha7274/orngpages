import { describe, expect, it } from 'vitest';
import { toModelSchema } from './model-schema';

describe('toModelSchema', () => {
  it('drops patterns providers reject and describes them instead, at any depth', () => {
    const schema = {
      type: 'object',
      properties: {
        theme: {
          type: 'object',
          properties: { primary: { type: 'string', pattern: '^#[0-9a-f]{6}$' } },
        },
      },
    };
    expect(toModelSchema(schema)).toEqual({
      type: 'object',
      properties: {
        theme: {
          type: 'object',
          properties: {
            primary: {
              type: 'string',
              description: 'Must be a hex color like #f4a261 (six lowercase hex digits).',
            },
          },
        },
      },
    });
  });
});
