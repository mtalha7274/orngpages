# App logos on the connect card

One file per app, named by its id in `packages/shared/src/mcp/hosts.ts` (`claude`, `chatgpt`, `gemini`,
`claude-code`, `codex`, `antigravity`, `vscode`, `cursor`). `AppLogo` picks them up by name; an app without a file
shows a plain code mark.

- `<id>.svg` (or `.png`): shown as it is, in its own colours.
- `<id>.mono.svg`: a one-colour logo (black or white); it's drawn in the text colour, so it shows in light and dark.

Claude and Cursor come from Simple Icons (CC0, simple-icons 16.40.0); ChatGPT (OpenAI's mark), Codex, Antigravity,
Claude Code and Gemini from Lobe Icons (MIT, @lobehub/icons-static-svg 1.107.0). The marks stay their owners'
trademarks: shown only to name the app the owner connects. VS Code has no file on purpose: its brand rules
(code.visualstudio.com/brand) don't allow its icon next to its name.
