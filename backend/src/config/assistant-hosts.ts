/**
 * ORNGBOT-REBRAND-PLAN BR1.4: the host outside sites load the chatbot's popup from: `ASSISTANT_WIDGET_HOST` (the bot
 * product's own domain), else `<ASSISTANT_WIDGET_LABEL>.<ROOT_DOMAIN>` (a self-hosted install's own).
 */
export function assistantWidgetHost(
  assistant: { ASSISTANT_WIDGET_HOST?: string; ASSISTANT_WIDGET_LABEL: string },
  rootDomain: string,
): string {
  return assistant.ASSISTANT_WIDGET_HOST ?? `${assistant.ASSISTANT_WIDGET_LABEL}.${rootDomain}`;
}

/** BR1.5: another server's chatbot (`CHATBOT_URL`, or its old name `ORNGBOT_URL`), without a trailing slash. */
export function remoteChatbotUrl(assistant: {
  CHATBOT_URL?: string;
  ORNGBOT_URL?: string;
}): string | null {
  return (assistant.CHATBOT_URL ?? assistant.ORNGBOT_URL)?.replace(/\/$/, '') ?? null;
}
