// Conventional Commits are recommended, not required: the commit-msg hook prints warnings but never blocks a commit.
// Suggested format: `type(scope): subject`, with the plan task ID in the scope or body,
// e.g. `feat(chat): B9.4.2 context builder` or `chore: initial shell`.
import conventional from '@commitlint/config-conventional';

const asWarnings = Object.fromEntries(
  Object.entries(conventional.rules).map(([name, [level, ...options]]) => [
    name,
    [level === 2 ? 1 : level, ...options],
  ]),
);

export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    ...asWarnings,
    // Subjects may start with a plan task ID (B9.4.2, F1.3.1), which the default case rule rejects.
    'subject-case': [0],
  },
};
