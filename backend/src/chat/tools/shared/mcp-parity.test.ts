import { describe, expect, it } from 'vitest';
import { APP_LANE_TOOLS, BACKEND_LANE_TOOLS, LANES } from '../../../agent/runner/lanes';
import { TOOL_ORDER } from '../../../mcp/server/mcp-server.factory';
import { BACKEND_CHAT_TOOLS } from './backend-chat.tools';
import { PROJECT_CHAT_TOOLS } from './project-chat.tools';

/** The chat's own tools for the same thing. Most were there first: the MCP tool runs them (`agent-bridge.ts`). */
const UNDER_ANOTHER_NAME: Record<string, readonly string[]> = {
  read_files: ['read_file'],
  run_check: ['check_site', 'check_app', 'seo_review', 'get_backend'],
  // On an owner's Supabase it tests as a visitor who isn't signed in, like `test_app`.
  test_app: ['verify_project'],
  edit_file: ['edit_files'],
  write_file: ['write_files'],
  apply_changes: ['write_files', 'edit_files'],
  undo: ['revert_change', 'list_recent_changes'],
  ask_owner: ['request_details', 'present_options'],
  change_records: ['add_records', 'update_records', 'delete_records', 'add_collection'],
  update_business_details: ['update_site_settings'],
  search_photos: ['search_stock_photos'],
  publish_project: ['publish_site'],
  connect_domain: ['start_domain_connection', 'get_domain_status'],
};

/** What the chat has no tool for, and why that's right. */
const NOT_IN_THE_CHAT: Record<string, string> = {
  list_projects: 'A chat belongs to one project, and must not reach another.',
  create_project: 'A chat belongs to one project; a new one is made on "Your sites".',
  use_project_data:
    'It names another project, which a chat (it reads what visitors wrote) must not reach. The owner picks it in the project’s settings.',
  get_project:
    'In every prompt: the project, its pages, details and capabilities. Live or not: get_publish_status.',
  get_kit_reference:
    'In the prompt of the turn that needs it: the kit, the app’s data, the Supabase guide. Examples: layout_examples.',
  take_screenshot:
    'The chat’s models can’t see pictures. After design work, or when asked how the site looks, code takes them and a model that can see reviews them.',
  save_attachment_to_site: 'An image sent in the chat is in the project’s images already.',
  read_messages: 'The conversation is the prompt.',
  post_message: 'The reply is the message.',
  get_handoff: 'Notes between outside apps. The chat has its own summary.',
  write_handoff_note: 'Notes between outside apps. The chat has its own summary.',
  export_log: 'A copy of the log for another app.',
};

const offered = new Set([
  ...Object.values(LANES).flatMap((lane) => lane.tools),
  ...Object.values(APP_LANE_TOOLS).flat(),
  ...Object.values(BACKEND_LANE_TOOLS).flat(),
]);
const shared = [...BACKEND_CHAT_TOOLS, ...PROJECT_CHAT_TOOLS].map((spec) => spec.name);

/** EXTERNAL-BACKEND-PLAN EB9.2: what a connected AI can do with a project, our own chat can do too. */
describe('the MCP server’s tools and our own chat’s', () => {
  it.each(TOOL_ORDER)('%s is in the chat, or there’s a reason it isn’t', (name) => {
    const places = [offered.has(name), name in UNDER_ANOTHER_NAME, name in NOT_IN_THE_CHAT].filter(
      Boolean,
    );
    expect(
      places.length,
      `${name}: share it (chat/tools/shared), name the chat’s own tool for it, or say why not, once`,
    ).toBe(1);
  });

  it('names only tools a lane really has', () => {
    for (const [name, own] of Object.entries(UNDER_ANOTHER_NAME)) {
      expect(TOOL_ORDER).toContain(name);
      for (const tool of own) expect([...offered]).toContain(tool);
    }
    for (const name of Object.keys(NOT_IN_THE_CHAT)) expect(TOOL_ORDER).toContain(name);
  });

  it('offers every shared tool in a lane', () => {
    for (const name of shared) {
      expect(TOOL_ORDER).toContain(name);
      expect([...offered]).toContain(name);
    }
  });
});
