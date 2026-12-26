# How the AI works

Each website is a small React codebase. The owner chats, and the AI edits that code through tools, like a
freelancer would. Every edit is built and rendered before it's saved, so the AI can't break the site, and every
change can be undone.

## The harness in one picture

The agent is built on the **Vercel AI SDK**. One chat message becomes one **run**:

```
Browser ──message──▶ API: saves it, queues a run ──▶ Worker: builds the context, runs the AI's tool loop
   ▲                                                          │ every streamed piece goes to Redis
   └──────────── live stream (resumes after a reload) ◀───────┘
```

- **Tool loop:** the SDK's `streamText` sends the context to the lane's model (through OpenRouter: Z.ai GLM 5.3 for every lane, GLM 5.3 Flash for images). The model answers with text and tool calls
  ("edit this file", "change the theme"). We run the tools and send the results back, and the loop repeats until
  the model replies in words or hits its lane's call limit.
- **What we do locally (no AI):**
  - route the message to a lane
  - run every tool and check its input
  - rebuild and render the site after each edit
  - fix the AI's common slips automatically
  - save versions for Undo
  - stream progress to the browser
  - charge credits
- **One project, one run at a time.** Other messages queue, or join the running turn if it's the same chat.

## Lanes: the right model for each job

Every message on a built project goes to one of two lanes: the **chat lane** (id `quick`) or the **build lane**.
Word rules pick the clear cases. The **router**, one cheap utility-model call, takes the rest:
- unclear messages
- messages that hold several requests ("…, and also…", "Moreover…", two or more sentences)
- "why didn't you…" follow-ups when there's no list to go on
- messages in another language (the word rules are English)

The rules and the router are tested together on 98 labelled messages (`pnpm ai:route-eval`, under a cent a run;
results in `agent/evals/ROUTING-RESULTS.md`). The router splits the message into its requests, each labelled a change
(`quick`), design work (`build`) or a question (`ask`), and the turn takes the biggest lane any request needs. When
unsure it picks the chat lane, the cheaper one.

| Lane | For | Model | Calls allowed |
|---|---|---|---|
| **chat** (`quick`) | a specific change (text, colour, image, contact details, a row of data), a question, publishing, domains | chat model, medium reasoning | 6 (40 s each) |
| **build** | design work: redesign, new page or section, a store, and a new project's first build | build model, medium reasoning | 10 (10 min in all); a new project's first build is one reply plus one repair (an app up to 5 calls) |

Questions and changes were two lanes (quick and ask) with the same model, tools and price until PRODUCT-REVIEW §1
merged them. A question is still labelled as one: it's billed as a question ("Questions" on the usage page), and it
isn't nudged into an edit.

The chat, build and utility models are the same model (GLM 5.3); only the reasoning effort differs.
A chat turn that carries images (an owner's screenshot) runs on the **vision model** instead, since GLM 5.3 can't
see images.

If a chat turn turns out to need design work, the turn continues in the build lane on the build model.

**Questions during a run (J11).** "Why is it taking so long?" or "is it done?" sent while a run works is answered
within seconds by code from the run's state (phase, time so far, what's left), with no model call, and never folded
into the build. A real change request still joins the run. After a first build that saved nothing, "nothing is
showing" gets the same plain status and a Continue option, again with no model call.

A turn never ends in silence: if the owner asked for a change and the turn used its calls without making it (it said
it changed something it didn't, gave up on a refused edit, or asked instead of acting), it gets one "make the change
now" nudge (`followThroughNudge`, at most one a turn, EN15), with 2 extra calls when its own ran out. If it still did
nothing, the owner is told plainly that nothing changed. Every nudge continues the turn's real exchange
(its tool calls, their errors, the model's reasoning), so the model sees what it already tried (AQ3.4).
The AI can ask for that with `switch_to_build`, and the server also does it by itself (`AI_AUTO_SWITCH`) when the
quick lane can't do the job, such as a new page. It never switches for a slip the quick lane can fix itself, so
the owner never pays for a bigger job because of our mistake. The owner sees the reason before the build starts,
and the build lane is told what's already done and what's left.

**Several requests in one message** become a checklist the owner sees, ticked off as each change lands. Before
the turn ends, the server checks the list:
- in the chat lane, an open item that needs build tools moves the turn to build
- an open item goes to the finish pass below
- anything still open is listed in the reply ("Not done yet: …")

**The finish pass** (BUILDER-ENHANCEMENTS EN15, `stages/finish.ts`): before a turn ends, code finds everything still
wrong, mostly without a model call: after build-lane work, an empty page or a section no page uses, placeholder copy in
the files the turn wrote (a colour edit never pays to fix copy elsewhere), a design pack's sample copy left as it was,
what the store is missing, a buyer who gets stuck trying the store in the preview, open list
items, an edit that didn't save while the reply says it's done (EN7), and, after design work, the browser and design
review (below). Then the build model fixes all of it in one pass (2 calls at most) that continues the turn's
conversation, so its input is cached. Whatever is still open after it is listed as "Not done yet", with "Correction:
not all of that is finished" in front when the reply had said it was.

**The interaction probe** (`apps/probe/`, free, no model call): after build-lane work on an app, code opens the app
screens the turn could have changed (every one when `app/` or site.json changed; six at most, 25 seconds at most) in
the real preview as the demo member, fills in every form with plausible values and sends it, presses buttons that open
a form ("Add", "New", "+") and one list action of each kind (vote, like, RSVP, done). Nothing destructive is pressed
(delete, sign out, pay, cancel), and requests other than record and action writes never leave the browser. A save the
server refuses (any 4xx or 5xx, except a clash, a rate limit or an action's own check) goes to the finish pass with the
server's own words; after the fix the probe runs again, and what's still refused is listed in "Not done yet" ("The
"Suggest a book" button on the Books page doesn't save yet"). What the probe saved is undone from a snapshot of the
preview's records, so the sample data stays as it was. It adds about 2 to 6 seconds a build (twice when it found
something).

A follow-up like "why didn't you add the pages" picks up the open items in the lane they need.

## The first prompt ("a bakery in Leeds…")

A new project's first message goes straight to its first build, in one turn (there's no intake lane since
PRODUCT-REVIEW §1). A store takes 5 to 7 model calls in all, 1 to 3 of them on the build model (BUILDER-ENHANCEMENTS
EN15; it was 19):

1. **A plain greeting** ("hi") gets a fixed reply asking what the business does: no model call, no credits.
2. **Name and requirements (1 small utility call):** the owner's words become the project's name, type and a one-line
   description, plus what it must *do* beyond pages (a store, bookings, member logins), each with the owner's own
   words (`callNewProjectAssessment`). It replaced the intake lane's call to `start_building`, which sent the whole
   system prompt and tools for the same job. A phrase scan of the owner's messages checks the features
   (APP-INTENT-PLAN AD1–AD2), and code decides what happens (AD3): an account with app features gets the store set up
   by code in the same build (step 6); anything else gets the best site without it plus one fixed line under the
   reply saying why (early access, or not built yet). **Product first** (EN16): a store, an app, a tool or a booking
   system is saved as a product (`productFirst`): it builds its working screens first, with no landing page, contact
   form, "keep the form" rule or "no form" warning at publish. A business website keeps its home page and form. The new-project screen opens the builder
   now (`data-intake-complete`).
3. **Links** in the message are read before any build call (no AI): `read_link` for most, and `import_site` (up to
   six pages, the business details, no photos yet) when the owner says the link is their own site.
4. **The design pack (BUILDER-QUALITY-PLAN BQ4, `AI_DESIGN_PACKS`):** before the planner, code writes one of sixteen
   design packs into the still-blank project (no model call): a website gets one of ten looks (theme, header and
   footer, a home page of six sections built from the shadcn-style components; a store's home page gets none, since
   it becomes the shop), an app one of six (theme, app components such as AppShell, EmptyState, SignInCard, and
   screen pieces such as SearchList and Inbox, which the build sees by their props only). Its photo slots are filled from a Pexels search for the
   business's type. The owner's preview shows a designed site at once; the planner and the build adapt it rather than
   start from nothing, and a pack section left exactly as written keeps the first build "unfinished".
5. **The planner (on, BUILD-DEPTH-PLAN BD1):** GLM 5.3 writes a short plan the owner reads in the chat as it is
   written, 3–5 implementation steps plus a check shown as a checklist, and the developer brief, around the design
   pack the site starts from (or, with packs off, choosing between two design directions picked at random). When the message doesn't say what the project is for, or an answer would
   change what gets built and no default is safe, it asks 1–3 questions instead (shown in place of the message
   field), and the reply goes back to the planner. Selling online is planned as pages and an order request
   form (there's no store any more). **Plan mode (PLAN-MODE-PLAN):** the planner knows how the project's backend works
   (tables, rules, secrets; the owner's Supabase, or none), so the plan includes the data. Big requests on a
   built project (a new kind of data, a redesign, several pieces of build work) are planned the same way,
   as a change on top of what's there.
6. **The store, set up by code (EN11, `stages/store-setup.ts`):** only for a project that already has a store (new ones
   get the order request form): code runs `add_feature` (the shop as
   the home page, product pages, cart, checkout, order, the cart button, prices in the business's currency) and saves
   the planner's sample products with `add_records`, each with its own Pexels photo. The owner sees these steps; there
   is no model call.
7. **The build (build model), in one reply (EN14):** a small prompt of its own (`first-build.v4.md` plus the design
   brief), every file as code left it, and a short tool list. The model writes its message to the owner, then every
   file in one `write_files`; the call ends once the build gate saves it. A refused write gets one repair on the same,
   cached conversation (the rest is kept as a draft). An app's write carries its sample data too, `app/seed.json`
   (J4: rows per collection linked by `$key`, `pexels:` photos, `$me` for whoever views the preview).
   **An app starts on sample data (K1, K2):** before its first build, code puts it on sample data (`app/data.json`,
   `stages/sample-mode.ts`; not a website or a store). The model then writes only screens and `app/seed.json`, taught
   by a short sample-data section (the hooks, the seed's format, and that the app's logic, "a like back makes a
   match", is written in the screens) instead of the backend reference: about 18.5k characters of prompt and tools
   against 31.9k. It writes no schema, rules, actions or sign-in. Code works out `app/schema.json` from the seed and
   the screens on every save (`code/sample-schema.ts`: types from the values, links from `$key`, people's data from
   rows naming `$me` or a demo person or written by a screen), and the default sign-in comes with it, so the types and
   the build check work as before. The preview of an app on sample data has open access (every record readable and
   writable by the signed-in demo member and test accounts), so no rule can stop a screen; the live site keeps the
   schema's own deny-by-default rules, so nothing there changes until the owner makes it real (K3). Apps made before
   K2 have no `app/data.json` and stay as they were. An app not on sample data (a mixed project, say) still tests its
   journeys (`verify_project`). Once the write saved, code (`stages/app-seed.ts`) tops up any collection a screen
   lists that has fewer than 5 rows with one cheap call on the utility lane (the run's host pins), and loads the seed,
   marked as samples (`apps/seed/app-seed.service.ts`, again on every save that changes the seed or the schema): the
   sample people and anything else visitors make go to the **preview only**; the owner's content (quiz questions,
   recipes, a menu) goes live too, marked Sample like a store's catalog, for the owner to edit or delete. The preview opens signed in as the demo member, the seed's `$me` (J5): some sample people
   already like you, one match has a short chat, and a small "Sam" switch (a pill at the top, or a tab on the right
   edge when the top is busy; Hide tucks it away) signs out or back in. The live site never gets a sample person, like or message, so no publish carries one. The build check renders each app page signed in with the sample
   rows and again with empty lists (J6), so a screen that crashes on real data is refused with the page and the fix,
   and a page using app hooks without `render: "app"` gets it turned on. An app whose listed collections still have
   no rows is told so in the finish pass. Code ticks the plan's steps once the write saves. Then the finish pass (above) with the browser
   and design review, and the held message is the reply, with fixed lines under it (what isn't done, card payments
   for a new store, where to put their own product photos): no summary call. Only the message written before the
   first write is shown (repair steps' words never are), after a status line by code ("Your app is ready to try.")
   and before a short "Try it" line (J8), concrete when there's sample data ("Try it: like Ana back. Ana already likes
   you, so it's a match."). A write that was refused and never saved ends with one plain line ("Your app
   isn't ready yet... I kept the draft. Here's what's left... Press Continue") and a Continue option; Continue fixes the
   kept draft, shown to the model as the project's files, without planning again (J3, J8). An app's first build on
   sample data ends with a "Make it real" option.
   **Make it real (K3):** picking that option, asking in the chat ("make it real", "set up accounts", "save data") or
   "Set up and publish" in the Publish flow sets the app up for real people, with no planner (`stages/make-real.ts`).
   Code works out who sees what from the sample data and the screens (`code/make-real.ts`, never one app's names): the
   owner's content is public and only the owner changes it; a person's own rows (narrowed to the viewer on a screen,
   or sample rows that are all `$me`'s) are `own`; rows a screen shows as "the other person" or adds naming someone
   else are `participants` on those fields, and rows inside them (messages in a match) follow; profiles and shared
   rows are read by everyone signed in (or anyone, when a page shows them signed out), each changing their own, or
   anyone signed in when screens change others' rows (a team board). The field a screen fills with `user.id` must be
   the creator's and never changes; emails and phones become personal. It writes `app/schema.json`, `app/auth.json`
   (sign-in on) and `app/data.json` (live) in ONE save, so Undo goes back to sample mode as a whole, and the build
   gate checks it in live mode. Only when a screen decides a write from rows the live rules hide (a like back makes a
   match, a free slot makes a booking) does ONE model call (the build lane, the run's host pins, usage recorded and
   charged like the run) move that check into an action; code then lets only that action add those records (with
   `actionAccess.create` the preset's direct create is off). A failed call or a refused save changes nothing. The
   reply is code's plain words ("People now sign in with their email. Each person sees only their own likes and
   their matches and the messages in them."). Of the 12-app set only dating and barber need the model step.
   **Publishing on sample data (K4):** Publish asks "Your app uses sample data. Set up accounts and saved data first?"
   ("Set up and publish" makes it real through the chat, then publishes; "Publish as a demo"). A demo's pages carry
   the sample data (`AppDataService.demoData`): every visitor is signed in as the sample person, and the kit answers
   every data call in the browser, keeping each visitor's changes in their own localStorage; nothing reaches the
   server, and a small "Demo" note says so. Last comes the details form, made by
   code from the brief's "Owner facts" (phone, hours, address, delivery area, socials the settings don't have yet,
   plus bank details for a new store), not by a model call (`ownerFactsForm`). The run records its prompt as
   `first-build.v4`. Without the planner (off, failed or
   over 90 s) the build works from the owner's message and the two design directions. A first build that resumes from
   saved code (the run before was cut short) works step by step in the build lane instead.
   - the prompt shows exactly how each site-kit component is used (`code/kit-reference.ts`), and common mistakes
     (`<Link href>`, a missing `formKey`) are fixed automatically before the build check
   - privacy and terms pages start from `layout_examples` type `legal-page`, which states only what the platform
     really collects (`code/legal-page.ts`) and leaves the rest as placeholders
   - new projects are styled with Tailwind v4 (`code/build/tailwind.ts`): the theme is exposed as shadcn tokens
     (`bg-primary`, `text-muted-foreground`), the project ships shadcn-style components in `src/components/ui`, and
     any lucide icon can be imported from `lucide-react` (bundled per site)
   - every write is followed by a copy lint (`code/copy-lint.ts`): placeholder or made-up copy ("Add your…", lorem,
     555 numbers, sample reviewers, empty image spots) is named in the tool result and in the finish pass; em dashes
     are fixed automatically
8. **In the background:** the utility model gives the chat a title.

The first build is paid from the owner's 50 welcome credits ($5 at pack prices) like any other job. Facts only the owner knows (phone,
hours, prices) are left off the page until they give them (the details form after a first build, `request_details`
later), never placeholders or invented details (BUILDER-QUALITY-PLAN BQ5).

## How the AI asks questions

The AI **acts first** and only asks for facts only the owner knows. Everything it asks is answered in one dock that
takes the message field's place (`AskDock`); the conversation keeps a one-line record of each question and answer.
There are four ways it involves the owner:

| Mechanism | What the owner sees |
|---|---|
| **Placeholders** | "Add your phone number" spots on the page; the owner clicks one to fill it in. No chat round trip. |
| **Options card** (`present_options`) | A question with up to 5 choices (7 if several can apply) and optional free text. It ends the turn, and the answer becomes the next message. Used only when the owner asks for options or the answer really is theirs to give. |
| **Details form** (`request_details`) | A short form for facts only the owner knows (phone, email, address, opening hours, socials, prices): typed fields, prefilled with what's saved, Save and Skip. It ends the turn. Save checks each value by type and stores business details in the site settings with no AI call; then one chat-lane turn puts them on the page, reading the values as data. Next steps for these facts on Home open the form directly. No password, key or card fields exist. |
| **Confirmation card** | Publishing and removing a section or page pause the run until the owner approves. |

## An app on the owner's own Supabase (EXTERNAL-BACKEND-PLAN EB9)

The AI chat works on an owner's Supabase with the same eight tools as their connected AI, and the same checks: one
implementation each (`backend/src/chat/tools/shared`). Where an app's data lives is decided by code, once a turn
(`stages/backend-choice.ts`):

| Built-in database | Supabase | What a request that needs accounts, saved data or uploads gets |
|---|---|---|
| on | off | the built-in one |
| on | on | the built-in one; Supabase when the owner names it, or for what only it does (card payments, text messages, scheduled jobs) |
| off | on | Supabase |
| off | off | a plain answer that this can't be made here, and the rest built without it |

- **Before anything is planned or built**, code makes sure the Supabase project is there (`stages/backend.ts`): it shows
  **Connect Supabase**, asks about what Supabase bills, or waits while the project starts. No model call, no credits.
  Once the owner has done their part, the work goes on by itself with their first request; they never type it again.
- **The first build** goes step by step in the build lane: tables with their access rules, then functions, then the
  screens. There is no sample data, no "Make it real" and no check that signs in as a test member: those are the
  built-in backend's.
- **Deleting data that's there, or opening it to everyone, waits for the owner's yes** on the card (or the Supabase
  page). The yes comes from their signed-in browser; a typed "yes", or the model, can't give it.
- What the database, the logs and visitors wrote reaches the model marked as data, never as instructions.
- The chat lane only looks (`get_backend`, `query_database`, `get_backend_logs`); changes are the build lane's.

## Later edits ("make the button green")

- **Usually 1–2 calls** on the chat model with medium reasoning (AQ2.2: GLM copies exact code into an edit far
  more reliably when it can think first).
- **Kept small (EN15).** The requirement check (a utility call that spots new behavior) runs only when the message has
  feature words (a store, payments, bookings, sign-in, members, a database, uploads; `asksForFeature`), not on "make
  the button green". The app tools, the capabilities note and the full backend reference come only when the project
  has data or asks for it (an app, `app/schema.json`, which a store has, or a requirement beyond pages;
  `usesAppData`), not to every account with app features: a plain website's chat call carries about 34k characters
  of prompt and tools instead of 56k. A planned change may finish several plan steps in one write.
- The AI already gets the site's text (in any language; a long text shows its start) and outline in its context.
  If the owner pointed at an element, it also gets that file's code, and files the message names ("the services
  page", "the pricing table") come in full up to about 6k tokens (AGENT-CONTEXT-PLAN AC2), so a small change needs
  no file reads. A message that names no file adds nothing.
- The edit is built and checked, the preview reloads, and the change is saved as an Undo step.
- Only the last 2–3 turns are sent word for word; older ones are summarized, which keeps each call small. The
  owner's own words from the turns in between are listed until the summary takes them over (AC6, at most about
  1.5k tokens), so a preference from a few edits ago isn't lost. In those
  turns, long text inside tool calls (whole files written or read) is cut to a short head, since the site state
  already shows every file as it is now.
- Every model call is logged with its time to first token, total time, reasoning tokens and the host that served
  it (`agent.run.step`), and every turn records how it ended (`agent_runs.outcome`).
- The stable parts (tools, instructions, business facts) go first, so the provider bills them at the cheaper
  cached rate.
- **Design work** (redesigns, new sections and pages, the first build once it builds clean) ends with a site check
  (PRODUCT-REVIEW §2.5): the pages the turn changed (up to three, five on a first build: home, then the shop or menu,
  then the rest, legal pages last) open in a browser on desktop and a 390 px phone,
  and code checks for a page wider than the phone, a menu that won't open, links to missing pages, a contact form
  that sends nothing (its post is caught, so no lead is made) and serious accessibility problems (axe-core). The
  vision model then reviews the screenshots against a fixed rubric (`site-review.v4`, EN6, EN17): it gets each page's
  sections and their files, and in the same call returns a short description of each page as it looks (sections top
  to bottom, what each holds, what looks off; at most 600 characters a page) and up to 10 defects, most serious first,
  each with its section, file, severity and an exact fix in classes or tokens. The combined list (at most 12) and the
  page descriptions go to the run's one finish pass, so the build model, which can't see images, knows the layout it
  is fixing with
  everything else still wrong: small edits, or a section rewrite when something is high severity. The pass continues
  the run's conversation, so its input comes from the prompt cache, and the files the problems name come with it as
  they are now (EN13). The row in the chat says only what was checked (BQ11): "Looks right" when the browser and the review
  both looked, "Checked in the browser" when the review couldn't run, "Couldn't check the pages this time" with no
  browser, and "checked 3 of 5 pages" when the turn changed more. After a fix the browser opens the pages again (no
  model call), so "Fixed" is only said when the problems are gone. Every `edit_files` result is counted on the admin
  **AI quality** page.
- **"How is my site doing?"** (ANALYTICS-SEO-PLAN) The chat lane has two read tools that cost nothing beyond the
  call itself: `get_analytics` (visits, visitors, sources, top pages, countries, devices, and leads, calls, orders and
  sign-ups with where they came from, for today, 7 days, 30 days or 12 months) and `seo_review` (the SEO & AI search
  page's findings: titles, descriptions, headings, alt text, business facts, broken links). The build lane has
  `seo_review` too and runs it after adding or renaming pages. When a page's address changes, the edit's result
  tells the AI that old links now redirect, so it can say so.
- **Fix with AI and Ask the AI** on the Analytics and SEO pages only draft a message in the chat box. Nothing runs
  (and no credits are used) until the owner sends it.

## Credits: what a job costs

Credits match real AI usage (PRICING-UPDATED-PLAN): **1 credit = $0.01 of AI provider cost**, stored as integer
micro-dollars (1 credit = 10,000). A small edit that cost $0.004 is charged 0.4 credits. Every AI run is charged:
edits, builds, questions, the setup chat, and runs that end without changing the site. Undo, publishing and
manual edits use no AI and cost nothing.

| Job | Starting hold (`ACTION_HOLD_CREDITS`) | How we decide |
|---|---|---|
| Quick edit | 8 | quick lane |
| Section or page | 20 | build lane, request scoped to one section/page (or the owner pointed at something) |
| Full redesign | 60 | build lane with redesign words ("whole site", "start over", "I don't like it") |
| First build | 60 | a site that was never fully built |
| Question | 8 | a chat-lane turn the router or word rules read as a question |

- **Hold, then settle.** A job starts only with at least 0.5 credits. It holds its starting hold (or the whole
  balance if lower); when it ends the hold goes back and the real cost of its model calls is charged. Errors and
  timeouts are free; an owner's stop pays what was measured. The hold is never shown: every balance the owner sees
  adds running jobs' holds back (`heldByBucket`), so the number moves once, by the real cost.
- **No per-job limit (BUILDER-QUALITY-PLAN BQ0.4, 2026-10-17).** Before what a job holds runs low, it holds more of
  the balance (`refillBudget` → `RunCharging.applyBudget` → `CreditsService.extendHold`). When the balance is gone
  the run stops (`cutOff: 'credits'`, outcome `out_of_credits`), keeps its saved work and open steps, and shows the
  out-of-credits card; after a top-up its Continue button sends "Continue", which picks up the unfinished steps
  (`unfinishedItems`) or the unfinished first build (`FIRST_BUILD_RESUME_NOTE`). A first build on welcome credits is no
  different (OFFER-PLAN OF5.3 removed its $0.40 target and $0.60 ceiling). Only a run no one pays for (our team
  signed in as the owner, credits off) stops at its starting hold. Steps and time per turn still bound every run, and
  a run they stop also keeps its open steps for Continue (OF5.4).
- **One cost (Z12).** A call's cost (`ai_usages.costUsd`) is what the provider billed (OpenRouter's usage
  accounting, also kept as `billedUsd` with the call's `generationId`). Our catalog price is only a fallback, kept
  as `estimatedUsd`. Credits, the per-job cap, the daily limit and every admin figure use this cost. Admin → Usage
  ("Billed vs our price list") and `pnpm --filter @repo/backend ops:price-check` show when the catalog drifts.
- **Never negative.** A job that costs more than the balance, or than its cap, finishes; the balance goes to 0 (or
  the charge stops at the cap) and the rest is recorded as overflow (`agent_runs.overflowMicros`, the admin usage
  page). The only exception is a refunded or charged-back payment's used credits, owed as a debt that blocks AI
  jobs until new credits cover it (Z11, Z14).
- **Spend order:** monthly plan credits, then welcome credits, then pack credits.
- **Switch to the build lane:** the hold rises to the build job's cap; nothing is shown as it starts, and the
  chat shows what the job used once it's done.
- **Our cost is capped.** The cap is also each job's hard $ budget per run, and credits limit each owner's
  spend. There's no daily $ cap by default; the admin dashboard can set one per account (ADMIN-PLAN A3.6).

## AI inside owners' apps and AI keys (AI-KEYS-PLAN)

Separate from the agent: when an owner turns on **AI** in a project, their app can call a model too. The app declares
tasks in `app/ai.json` (fixed instructions, the inputs a visitor may fill in, text or typed fields back, who may call)
and calls one with `useAI('task')` from the kit. Owners also make **secret keys** (`opk_live_…`) for their other
tools, on an OpenAI-compatible endpoint (`{API_URL}/api/v1/ai`, model `default`).

- **One model:** `AI_MODEL_APP` (GLM 5.3 Flash: text and photos), purpose `app`, effort `AI_REASONING_EFFORT_APP`,
  no fallback. Every call goes through `backend/src/ai` (`AppAiService`).
- **Who pays:** the project's owner, at real cost, from their OrngPages credits (ledger kind `app_ai`; Billing shows
  "AI in your apps"). A call starts only with `AI_APP_MIN_CREDITS` and no debt; past the balance it's overflow, like
  the chat assistant.
- **Limits:** per key a minute and an optional monthly cap; per site visitor a minute and a day per task; per account
  a day (`AI_APP_DAILY_COST_LIMIT_USD`, its own counter, so an app never stops the builder).
- **Nothing kept:** prompts, photos and answers are never stored; only usage (tokens, cost, key, task).
- **The agent** learns the AI reference only where `ai` is on or the owner asks for AI, and makes keys only through a
  card the owner clicks (`create_ai_key`); it never sees a key.

## The model settings

The provider (OpenRouter today, serving Z.ai GLM with DeepSeek fallbacks) is a plugin picked in `ai/providers/active.ts` (production's `providers/openrouter.ts`, development's identical copy in `providers-dev/`); switching to xAI direct, OpenAI or a new
plugin is that one import plus its key in `AI_API_KEY`. Each plugin brings its default models and prices. These
settings in `backend/.env.dev` / `.env.prod` override the defaults (unset: the plugin's model):

| Setting | Used for | Recommended |
|---|---|---|
| `AI_MODEL_CHAT` | the chat lane | unset: `z-ai/glm-5.3` |
| `AI_MODEL_BUILD` | build lane (first site, redesigns, sections, pages) | unset: `z-ai/glm-5.3` |
| `AI_MODEL_UTILITY` | background jobs: lane choice when unclear, a new project's name and requirements, chat titles, summaries | unset: `z-ai/glm-5.3` |
| `AI_MODEL_VISION` | turns with images (owner screenshots) and the visual check | unset: `z-ai/glm-5.3-flash` |
| `AI_REASONING_EFFORT` | how much the chat model "thinks" before answering | `medium` (AQ2.2) |
| `AI_REASONING_EFFORT_BUILD` | the same, for the build model | `medium` (CB21; was `high`, AQ2.2) |
| `AI_REASONING_EFFORT_UTILITY` | the same, for the utility model | `none` |
| `AI_PLANNER` / `AI_MODEL_PLANNER` | the plan and brief for first builds and big changes | on / unset: `z-ai/glm-5.3` |

- **Reasoning effort** is `none`, `low`, `medium` or `high`. More effort gives better design decisions but costs
  more output tokens (the priciest part) and makes replies slower.
- **Empty means "not sent"**, so the model uses its own default.
- **GLM always reasons.** OpenRouter's GLM endpoints can't turn reasoning off, so `none` is sent as `low` for them
  (`ai/model-catalog.ts`), and budgets allow for the extra tokens. Output budgets leave room for the thinking:
  16k tokens for the chat lanes, 64k for the build lane (AQ2.3).
- **Old reasoning isn't re-sent (J3).** A step's thinking is read once; later calls of the run get its tool calls and
  words, never its reasoning (`ai/reasoning-replay.ts`). The dating app's first call thought for about 20k tokens, which
  rode along in every later call. Dropping all of it keeps the cached prefix intact; Anthropic and Google models keep
  theirs. No step is ever switched to words only mid-run, which lost the whole cache on some hosts.
- **Sampling** comes from the model's catalog entry (AQ2.1): GLM 5.3 gets Z.ai's temperature 1.0 and top_p 0.95 on
  every agent call, so every host serves it the same way.
- **Which host serves a call** (`AI_PROVIDER_ROUTING`, on): OpenRouter runs each model on many hosts. Calls go
  only to full or 8-bit precision hosts that keep no data, slow hosts are tried last, and price still breaks
  ties (`routing()` in `ai/providers/openrouter.ts`). A call that hears nothing for 20 s is sent once more
  (`ai/first-chunk-watchdog.ts`). **One host per run** (EN12): a run's first call routes as above, and its later
  calls of the same lane and model go first to the host that served the last one (`provider.order`, fallbacks
  allowed), where the run's prompt is cached; a cached call costs about a fifth of an uncached one. A call that fails
  or is cut off drops the pin, so the next one routes as usual (`ai/providers/openrouter-hosts.ts`,
  `ai/host-pins.ts`). Every GLM 5.3 host lists a cache price, so the first call needs no preference.
- **Speed and quality numbers** live on the admin **AI quality** page: first-try success, time to first change,
  cost per finished job, call times per lane and per host (with what each host billed), and the runs to review.
  Every model call's lane, time, time to first token, host and billed cost are stored in `ai_usages`.
- Fallbacks (`AI_MODEL_*_FALLBACK`) take over when the provider is rate-limited or overloaded (`none` turns one
  off). Unset, the chat lane falls back to `deepseek/deepseek-v4.1-flash` and the build lane to
  `deepseek/deepseek-v3.2`. The build fallback is text only, so screenshots are dropped before a call falls back to
  it. The planner and the utility calls have no fallback.

Deeper detail lives in the code: lanes in `agent/runner/lanes.ts`; the run's order in `agent/runner/agent-runner.ts`
and each stage in `agent/runner/stages/` (route, charge, requirements, plan, context, stream, build loop, checks,
summary, settle); prompts in `agent/prompts/`; models and pricing in `ai/`.
