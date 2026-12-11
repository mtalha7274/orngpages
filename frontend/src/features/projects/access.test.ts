import { describe, expect, it } from 'vitest';
import { askOwner, can, canOpenPanelTab } from './access';

const editor = { access: { rights: ['view', 'chat', 'edit'] as const, ownerName: 'Sam' } };

describe('project access in the dashboard (TEAMS-PLAN TM1.5)', () => {
  it('lets the owner do everything', () => {
    expect(can({}, 'owner')).toBe(true);
    expect(canOpenPanelTab({}, 'secrets')).toBe(true);
  });

  it("hides what a member's rights don't open", () => {
    const project = { access: { ...editor.access, rights: [...editor.access.rights] } };
    expect(can(project, 'edit')).toBe(true);
    expect(can(project, 'publish')).toBe(false);
    expect(canOpenPanelTab(project, 'analytics')).toBe(true);
    expect(canOpenPanelTab(project, 'contacts')).toBe(false);
    expect(canOpenPanelTab(project, 'chatbot')).toBe(false);
  });

  it('names the owner to ask', () => {
    expect(askOwner({ access: { rights: [], ownerName: 'Sam' } })).toBe('Sam');
    expect(askOwner({ access: { rights: [], ownerName: null } })).toBe('the owner');
  });
});
