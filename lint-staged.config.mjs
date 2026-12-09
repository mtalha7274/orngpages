// Oxlint picks up the nearest nested .oxlintrc.json for each file (frontend, backend, packages).
export default {
  '*.{ts,tsx,js,mjs,cjs}': ['oxlint --fix --deny-warnings', 'prettier --write'],
  '*.{json,css,html,yml,yaml}': 'prettier --write',
};
