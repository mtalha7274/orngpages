/**
 * MCP-FIRST-PLAN MF8.2: an outside AI on any plan costs us builds and storage, not AI credits. Saves an hour per
 * account, on every plan; Free gets fewer. The server enforces these (`backend/src/mcp/server/free-limits.ts`) and
 * the pricing page's Compare plans shows them.
 */
export const SAVES_PER_HOUR = { free: 300, paid: 2_000 } as const;

/** MF8.2: screenshots and app tests together, an hour per account, on Free. Paid plans keep each tool's own limit. */
export const FREE_BROWSER_CHECKS_PER_HOUR = 30;

/**
 * Every tool call from an outside AI, per account, on Free (you, 2026-12-07): an hour and a day. Paid plans have neither,
 * only the per-minute limits every plan has. When one is used up, the AI tells the owner that upgrading removes it.
 */
export const FREE_CALLS = { perHour: 300, perDay: 1_000 } as const;
