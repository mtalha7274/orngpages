import { PRODUCT_NAME } from '@repo/shared';

/** The words to paste into the owner's AI. Its `create_project` adds the project to the connection it came from. */
export const NEW_PROJECT_PROMPT = `Make a new ${PRODUCT_NAME} project for my business and build its site. Ask me what you need to know first.`;

/** With a request typed at sign-up waiting (the AI reads it with `read_messages`, you 2026-12-07). */
export const REQUEST_PROMPT = `Read what I asked for on ${PRODUCT_NAME} (read_messages), then make the project and build it.`;
