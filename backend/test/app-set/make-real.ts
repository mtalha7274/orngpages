/**
 * BUILDER-ENHANCEMENTS K5: what "Make it real" should give each of the 12 apps, from its sample build. `access` is the
 * line `describeDecisions` prints for a collection (its preset, or read and write apart); `modelStep` lists the screen
 * writes whose check must move to the server (`file>collection`), empty when the presets fit the screens as they are.
 */
export interface MakeRealExpectation {
  access: Record<string, string>;
  modelStep: string[];
  /** After the model step: collections only an action may add to (their direct create is off). */
  granted?: string[];
}

export const MAKE_REAL: Record<string, MakeRealExpectation> = {
  dating: {
    access: {
      profiles: 'members',
      likes: 'own',
      matches: 'participants:aId,bId',
      messages: 'participants:matchId',
    },
    modelStep: ['src/pages/Home.tsx>matches'],
    granted: ['matches', 'likes'],
  },
  habits: { access: { habits: 'own', checkins: 'own' }, modelStep: [] },
  kanban: {
    access: { columns: 'public', cards: 'read members, write members' },
    modelStep: [],
  },
  recipes: { access: { recipes: 'public', saves: 'own' }, modelStep: [] },
  quiz: { access: { questions: 'public', attempts: 'own' }, modelStep: [] },
  barber: {
    access: { barbers: 'public', services: 'public', bookings: 'own', taken: 'members' },
    modelStep: ['src/pages/Book.tsx>bookings'],
    granted: ['bookings', 'taken'],
  },
  inventory: {
    access: { items: 'read members, write members', movements: 'members' },
    modelStep: [],
  },
  chatroom: { access: { posts: 'public', handles: 'public' }, modelStep: [] },
  fitness: { access: { workouts: 'own' }, modelStep: [] },
  marketplace: {
    access: {
      listings: 'public',
      threads: 'participants:buyerId,sellerId',
      notes: 'participants:threadId',
    },
    modelStep: [],
  },
  potluck: { access: { dishes: 'public' }, modelStep: [] },
  cats: { access: { cats: 'public', outfits: 'own', verdicts: 'own' }, modelStep: [] },
};
