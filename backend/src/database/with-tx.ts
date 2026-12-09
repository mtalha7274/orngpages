import type { DataSource, EntityManager } from 'typeorm';
import type { IsolationLevel } from 'typeorm/driver/types/IsolationLevel';

/** Postgres SQLSTATE for a serialization failure under SERIALIZABLE/REPEATABLE READ. */
const SERIALIZATION_FAILURE = '40001';

function isSerializationFailure(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === SERIALIZATION_FAILURE
  );
}

/** Runs `fn` in a transaction, retrying up to twice more (3 attempts total) on a serialization failure. */
export async function withTx<T>(
  dataSource: DataSource,
  fn: (manager: EntityManager) => Promise<T>,
  options?: { isolation?: IsolationLevel },
): Promise<T> {
  const isolation = options?.isolation ?? 'READ COMMITTED';
  let attempt = 0;
  for (;;) {
    attempt += 1;
    try {
      // Sequential by nature: each retry depends on the previous attempt's outcome.
      // eslint-disable-next-line no-await-in-loop
      return await dataSource.transaction(isolation, fn);
    } catch (error) {
      if (!isSerializationFailure(error) || attempt >= 3) {
        throw error;
      }
    }
  }
}
