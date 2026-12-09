import type { ColumnOptions } from 'typeorm';

/**
 * PRICING-UPDATED-PLAN Z3.1: a `bigint` of micro-dollars (1 credit = 10,000) read back as a JS number. Postgres
 * hands `bigint` over as a string; amounts here stay far below 2^53, so a number is exact.
 */
export function microsColumn(options: Pick<ColumnOptions, 'nullable'> = {}): ColumnOptions {
  return {
    type: 'bigint',
    default: options.nullable ? undefined : 0,
    nullable: options.nullable ?? false,
    transformer: {
      to: (value: number | null | undefined) => value,
      from: (value: string | number | null) => (value === null ? null : Number(value)),
    },
  };
}
