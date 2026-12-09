import { createContext, useContext } from 'react';

/** Which chat a message belongs to, for things inside a message that call the API (a file chip's viewer, FA4.2). */
export const ChatLocationContext = createContext<{ projectId: string; sessionId: string } | null>(
  null,
);

export function useChatLocation() {
  return useContext(ChatLocationContext);
}
