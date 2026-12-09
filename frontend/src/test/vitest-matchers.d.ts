// jest-dom matchers for Vitest, declared here rather than via `@testing-library/jest-dom/vitest` in tsconfig:
// pnpm can install several peer variants of vitest, and the package's own augmentation may attach to a different
// copy than the one this app compiles against. Declaring it locally always targets the frontend's `vitest`.
import type { TestingLibraryMatchers } from '@testing-library/jest-dom/matchers';

declare module 'vitest' {
  interface Assertion<T = unknown> extends TestingLibraryMatchers<unknown, T> {}
  interface AsymmetricMatchersContaining extends TestingLibraryMatchers<unknown, unknown> {}
}
