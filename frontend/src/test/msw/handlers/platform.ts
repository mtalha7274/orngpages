import { http, HttpResponse } from 'msw';

/** MCP-FIRST-PLAN MF2.2: the builder's AI chat is on site-wide (the default). Tests override it. */
export const platformHandlers = [
  http.get('*/api/v1/platform/status', () => HttpResponse.json({ builderChat: true })),
];
