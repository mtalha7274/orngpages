# OPEN-SOURCE-PLAN OS5.3: the builder's Terminal in Docker (/etc/profile.d, read by its login shell). Debian's
# /etc/profile resets PATH, so the tools installed into the terminal volume (npm's prefix is $HOME/.npm-global) are
# put back on it. The terminal runs on the server: the Claude Code or Codex on the owner's own computer isn't here, so
# until one is installed, it says how.
if [ -n "${ORNGPAGES_PROJECT_ID:-}" ]; then
  export NPM_CONFIG_PREFIX="$HOME/.npm-global"
  export PATH="$HOME/.npm-global/bin:$HOME/.local/bin:$PATH"
  if ! command -v claude >/dev/null 2>&1 && ! command -v codex >/dev/null 2>&1; then
    printf '\n  This terminal runs inside your Docker container, not on your computer, so the Claude Code or\n'
    printf '  Codex installed on your computer is not here. Install one once (it stays across updates):\n\n'
    printf '    npm install -g @anthropic-ai/claude-code   then run: claude\n'
    printf '    npm install -g @openai/codex               then run: codex\n\n'
  fi
fi
# OS5 (2026-12-10): Codex's connection to this install's MCP server takes its token from here (written by the
# terminal on each start; Claude Code reads the file itself).
if [ -n "${ORNGPAGES_PROJECT_ID:-}" ] && [ -r "$HOME/.orngpages/mcp-token" ]; then
  ORNGPAGES_MCP_TOKEN="$(cat "$HOME/.orngpages/mcp-token")"
  export ORNGPAGES_MCP_TOKEN
fi
