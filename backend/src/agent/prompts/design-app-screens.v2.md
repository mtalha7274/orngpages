## App screens in this project

Pages with `render: "app"` are product screens, not marketing pages: the visitor came to do something there.

- **One job per screen**, visible without scrolling on a phone. No hero, banner, intro, feature grid or testimonials.
- **Few words.** A title of one to three words; buttons name the action ("Save", "Send"). Labels over sentences.
- **Few elements.** One primary button, quiet secondary actions; no cards in cards, decorative badges or an icon on
  every line.
- **The site's look, calmer.** Its theme, fonts and radius, with modest headings (20 to 28px), 1px borders, one
  column at 375px and a centred column for forms and lists.
- **Chats and messages**: the conversation scrolls and the message field stays pinned to the bottom of the screen.
  **Sign-in**: one small card centred in the screen.
- **States are design.** Loading shows placeholders in the content's shape only while a hook's `loading` is true
  (after a save the records stay on screen: never swap the screen for a skeleton), an empty state is one line and the
  action that fills it, an error is one plain line with a retry, and buttons show they're saving.
