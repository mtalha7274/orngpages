/** The chatbot product's mark, in the text's colour. */
export function ChatbotMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 32 32" fill="currentColor" className={className}>
      <path d="M30.92 14.48A15 15 0 1 0 14.75 30.95V20.43H21.05V14.48Z" />
    </svg>
  );
}
