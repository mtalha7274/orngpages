/** Enums shared by more than one entity (BACKEND-PLAN §4). */

export type Actor = 'OWNER' | 'AI' | 'SYSTEM' | 'VISITOR';
export const ACTORS: Actor[] = ['OWNER', 'AI', 'SYSTEM', 'VISITOR'];
