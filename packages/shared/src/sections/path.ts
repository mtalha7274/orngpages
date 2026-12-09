/** Typed errors for `getAtPath`/`setAtPath` (B5.1.5). */
export class PathError extends Error {
  constructor(
    readonly code: 'INVALID_PATH' | 'INDEX_OUT_OF_RANGE',
    message: string,
  ) {
    super(message);
    this.name = 'PathError';
  }
}

function parseSegments(path: string): (string | number)[] {
  if (!path) {
    throw new PathError('INVALID_PATH', 'Path must not be empty');
  }
  return path.split('.').map((segment) => {
    if (/^\d+$/.test(segment)) {
      return Number(segment);
    }
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(segment)) {
      throw new PathError('INVALID_PATH', `Invalid path segment "${segment}" in "${path}"`);
    }
    return segment;
  });
}

/** Reads a value at a dotted/indexed path like `items.2.title`. Throws `PathError` if the path doesn't exist. */
export function getAtPath(content: unknown, path: string): unknown {
  const segments = parseSegments(path);
  let current: unknown = content;
  for (const segment of segments) {
    if (typeof segment === 'number') {
      if (!Array.isArray(current)) {
        throw new PathError('INVALID_PATH', `Expected an array at "${segment}" in "${path}"`);
      }
      if (segment < 0 || segment >= current.length) {
        throw new PathError('INDEX_OUT_OF_RANGE', `Index ${segment} out of range in "${path}"`);
      }
      current = current[segment];
    } else {
      if (typeof current !== 'object' || current === null || Array.isArray(current)) {
        throw new PathError('INVALID_PATH', `Expected an object at "${segment}" in "${path}"`);
      }
      current = (current as Record<string, unknown>)[segment];
    }
  }
  return current;
}

/** Returns a new value with `path` set to `value`, leaving `content` untouched (structural sharing otherwise). */
export function setAtPath<T>(content: T, path: string, value: unknown): T {
  const segments = parseSegments(path);
  return setAtSegments(content, segments, value) as T;
}

function setAtSegments(current: unknown, segments: (string | number)[], value: unknown): unknown {
  const [head, ...rest] = segments;
  if (head === undefined) {
    return value;
  }
  if (typeof head === 'number') {
    if (!Array.isArray(current)) {
      throw new PathError('INVALID_PATH', `Expected an array at index ${head}`);
    }
    if (head < 0 || head >= current.length) {
      throw new PathError('INDEX_OUT_OF_RANGE', `Index ${head} out of range`);
    }
    const next = [...current];
    next[head] = rest.length === 0 ? value : setAtSegments(current[head], rest, value);
    return next;
  }
  if (typeof current !== 'object' || current === null || Array.isArray(current)) {
    throw new PathError('INVALID_PATH', `Expected an object at "${head}"`);
  }
  const record = current as Record<string, unknown>;
  return {
    ...record,
    [head]: rest.length === 0 ? value : setAtSegments(record[head], rest, value),
  };
}
