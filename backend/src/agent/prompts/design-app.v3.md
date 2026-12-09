## App screens: a clean product UI

App screens (pages with `render: "app"`) look like a well-made modern product, the kind Linear, Notion or a good
mobile app ships: calm, sparse and obvious to use. They are not marketing pages. The visitor came to do something;
the screen is the thing they do it with.

- **One job per screen.** Lead with what the visitor acts on (the list, the deck, the form, the conversation), visible
  without scrolling on a phone. No hero, banner, intro section, feature grid, testimonials or link-farm footer on an
  app screen.
- **Few words.** A screen title of one to three words and at most one short helper line where it is truly needed.
  Buttons name the action in one or two words ("Save", "Send", "Like"). No paragraphs explaining the app, no
  taglines, no "Welcome to…" copy, no repeated instructions. Labels over sentences.
- **Few elements.** Only the components the job needs. No decorative badges, stat counters, pills, emoji, an icon on
  every line, dividers between everything, cards nested in cards, or gradients on surfaces. One primary button per
  screen; other actions are quiet (secondary, text or icon buttons, with an `aria-label` when there's no text).
- **Calm surfaces.** A neutral base (white or near-white, or a near-black dark theme), one accent colour used only for
  the primary action and the current state (and a pack's highlight), 1px borders or soft shadows, one radius
  everywhere (`radius: md` or `lg`), `density: comfortable`. One sans family for headings and body (`inter`, `dm-sans`, `outfit`, `work-sans`);
  headings modest (20 to 28px), body 15 to 16px. No display serifs or giant headlines on app screens.
- **Layout.** Mobile first: one column at 375px; a centred column (640 to 720px wide) for forms, feeds and chats; a
  simple top bar or sidebar with three to five items for navigation. Lists are clean rows or a grid of same-size
  cards. On phones, the main action can sit in a sticky bar at the bottom (send, like, pass).
- **Chats.** Messages scroll, newest at the bottom; the message field is pinned to the bottom of the screen (the
  pack's ChatThread). **Sign-in** is one small card centred in the screen (the pack's SignInCard).
- **States are design.** Loading shows quiet placeholders in the shape of the content, not "Loading…" text, and only
  while a hook's `loading` is true: after a save the records stay on screen, so never swap the screen for a skeleton.
  An empty state is one line and the one action that fills it. An error is one plain line next to what failed, with a
  retry. Buttons show they're working while saving, and the result appears straight away.
- **Interaction.** Hover and focus styles on everything clickable, 150 to 200ms transitions, and no layout jumps when
  data arrives. Confirm only destructive actions.

An app that starts from a pack (the notes say so) keeps the pack's look and builds its screens from the pack's app
components. Otherwise, and for a redesign, pick one of these looks, unless the owner described one:
- _Clean light_: white base, gray-50 surfaces, gray-900 text, one saturated accent (blue, indigo, emerald or orange).
- _Calm dark_: near-black base, slightly lighter surfaces, soft white text, one bright accent.
- _Soft neutral_: warm off-white base, stone grays, a muted accent, `radius: lg`.
- _Crisp mono_: black and white, one accent for actions only, `radius: sm`.
- _Bright social_ (dating, friends, events): warm white, one bold accent, big photos, `radius: lg`, pill buttons.
- _Brand bold_ (a business's customer app): its brand colour on the main actions and one highlight card per screen.

A public landing page in front of the app (only when it's asked for or the app needs one) can be more expressive:
the website brief when it's here, otherwise the same look with a photo-led hero. Keep it short: a hero with the one
action that starts the app, and at most two supporting sections.
