/** MCP-SERVER-PLAN 5: `take_screenshot`'s job on the `mcp` queue, answered by the worker. */
export const MCP_SCREENSHOT_JOB = 'screenshot';

export interface McpScreenshotJob {
  projectId: string;
  path: string;
  widths: 'phone' | 'desktop' | 'both';
}

/** JPEGs as base64; null when the page doesn't exist or there's no browser. */
export interface McpScreenshotResult {
  desktop: string | null;
  phone: string | null;
  reason?: 'NO_PAGE' | 'NO_BROWSER' | 'BUILD_FAILED';
}

/** MCP-FIRST-PLAN MF6.5: `test_app`'s job: our agent's `verify_project` journeys, in the worker's browsers. */
export const MCP_TEST_APP_JOB = 'test-app';

export interface McpTestAppJob {
  projectId: string;
  userId: string;
  grantId: string;
  /** `verify_project`'s input, already checked by the tool. */
  input: unknown;
}

/** MCP-FIRST-PLAN MF11.7: a card's picture once an app's stretch of work ends (debounced per app and project). */
export const MCP_CHANGE_PICTURE_JOB = 'change-picture';

export interface McpChangePictureJob {
  projectId: string;
  /** The project's owner, whose screens (and members') hear the new picture. */
  userId: string;
  grantId: string;
}
