/**
 * EXTERNAL-BACKEND-PLAN EB9.1: what our own chat's AI hears where an outside app gets a link to pass on. The owner sees
 * a card right in the chat, and their answer starts the work again, so the AI never asks, links or waits itself.
 */
export const IN_CHAT = {
  needsApproval:
    'Nothing was made yet. The owner sees a button in this chat to connect their Supabase account, once. Stop here: say in one sentence what the app needs it for. The work goes on by itself after they connected.',
  needsAgreement:
    'Nothing was made yet: Supabase adds a new project to the owner’s bill there. They see the question in this chat. Stop here without asking it yourself; their answer starts the work again.',
  approved: 'When the app needs one, create_backend makes it, without another question.',
  notApproved:
    'When the app needs one, call create_backend: it shows the owner a button here to connect their account, once, and makes the rest after that.',
  revoked:
    'Call get_backend: it shows the owner a button in this chat to approve it again. Carry on with what doesn’t need it.',
  waiting:
    'Nothing was changed yet: the owner decides, on a card in this chat. Don’t ask them yourself and don’t send it again; their answer comes here as a new message. Carry on with everything that doesn’t need it.',
} as const;
