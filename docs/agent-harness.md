# The AI's agent harness

How the AI runs: chats, runs, the run queue, streaming, compaction and tools. This page is the working reference;
the plan it came from (AGENT-PLAN) was removed once built and lives in git history.

Built on the **Vercel AI SDK v7** (`ai`, `@ai-sdk/react`). The provider is a plugin in `backend/src/ai/providers/`
(Z.ai GLM, with DeepSeek fallbacks, through OpenRouter today, picked in `active.ts`, key in `AI_API_KEY`). The language model is only ever created in
`backend/src/ai/model.factory.ts`.

## Words

| Term | Meaning |
|---|---|
| **Chat** (`agent_sessions`) | One conversation in a project. The owner sees one at a time: "Start fresh" archives it and opens a new one (PRODUCT-REVIEW §1). All chats edit the same site; what an earlier chat changed is told to the next one. Each person's chats are their own (TEAMS-PLAN TM0.6). |
| **Message** (`agent_messages`) | One AI SDK `UIMessage` (`parts` + `metadata`). User messages use a client-generated id. Each run's reply uses **the run id as its message id**. |
| **Run** (`agent_runs`) | Everything the AI does in answer to one message, plus anything steered in while it works. One run, one reply. |
| **Event log** | A Redis Stream per run (`agent:run:{id}`) holding every UI chunk. Streams are replayed from it, never from the model directly. |

## A run's life

```
POST /sessions/:sid/messages ──► RunService.submit
   │  same chat has a RUNNING run? ──► SteerInbox.push ──► 202 { disposition: 'steered' }
   │  project busy (RUNNING/QUEUED)? ──► agent_runs QUEUED ──► 202 { disposition: 'queued' }
   └► agent_runs RUNNING (unique partial index = per-project lock) ──► BullMQ `agent` job ──► 202 'started'

worker: AgentRunProcessor ──► AgentRunner.run(runId)   (each stage below is its own provider in agent/runner/stages/)
   open steer inbox, heartbeat every 20 s
   prelude: approved action from a confirmation card, links in the message (read_link)
   build context (compact first if the chat is long)
   streamText(tools, stopWhen: step cap | present_options | request_details | approval pending, prepareStep: steer + prune)
   every UI chunk ──► RunEventLog (Redis Stream) ──► any number of SSE readers
   reply persisted every 1.5 s and at the end
   finish ──► RunService.finish ──► log end marker ──► dispatchNext(project) (oldest QUEUED ► RUNNING)
             leftover steered messages ──► a new run

GET /sessions/:sid/stream[?runId] ──► SSE replay (Last-Event-ID = "runId:entryId") + live follow ──► [DONE]
```

Statuses: `QUEUED → RUNNING → COMPLETED | FAILED | ABORTED | INTERRUPTED | AWAITING_APPROVAL`, plus
`CANCELLED` (a queued run the owner cancelled).

### Steering
A message sent into the chat that's running is saved with status `steered` and pushed into
`agent:steer:{runId}`. `prepareStep` drains it before every model call and appends it as
`(The owner added while you were working:) …`. The push is a Lua check-and-push against the run's
`agent:steer-open:{runId}` key, and the runner closes that key before its final drain. So a message is
either folded in or picked up as the next run. It is never lost.

In the chat, a steered message waits in a card on top of the message box (`WaitingMessages`) until it's drained.
The drain writes a `data-steer` part into the reply at that point, and the chat shows the owner's bubble there,
inside the reply. Its own row is then left out of the history (`orderSteeredBeforeReplies`), so it shows once. One
the run never drained becomes the next run's message and shows as an ordinary one.

**Status questions** (BUILDER-ENHANCEMENTS J11): a steered message that only asks how it's going ("why is it taking
so long", "is it done?"; `isStatusQuestion` in `runner/status-answers.ts`: no change words, no files) goes to
`agent:steer-ask:{runId}` instead (`SteerInbox.pushAsk`, same open check). The run drains that list every 2 s while its
reply is open and answers each from its own state, with no model call: the owner's bubble (`data-steer`), then code's
answer (the phase from `currentBuildStatus`, the elapsed time, the checklist items still open). One left when the run
closes becomes the next run's message, like any leftover. After a first build that saved nothing, "nothing is
showing", "it's blank" or a status question is answered by code too (what happened, what's left, a Continue option),
with no planner and no model call (`isNothingShowing`, the `unsavedAsk` path in the runner).

### Confirmations (risky actions)
`tools/approval-policy.ts` decides which calls need the owner's OK: `publish_site` (unless the owner's own
words asked to publish), removing a page (`remove_page`, or deleting its file) or a section (deleting its file; not
in an unfinished first build), `delete_records` for more than 3 records, and `update_schema` when it removes fields.
Everything else, a full redesign included, just happens, with an Undo. The tool isn't run. The reply gets a `data-approval` card, and the run ends
`AWAITING_APPROVAL` with `pendingApproval` stored. `POST /runs/:id/approvals` marks the card answered and
queues a **continuation run**, whose prelude executes the approved tool (or notes the decline) and lets the AI
confirm briefly.

This is our own mechanism rather than the SDK's `toolApproval`, so approval never depends on the SDK
replaying approval state across processes.

### Stop, crashes, deploys
- **Stop:** `POST /runs/:id/abort` → a key kept for the run (6 h), so a worker that takes it later still sees it, and
  Redis pub/sub → the worker's `AbortController`. Tool calls still in line are skipped, and the one at work is waited
  for, so nothing is saved after the run is over (`tools/tool-calls.ts`). The run ends `ABORTED` and its partial reply is
  kept (`status: 'stopped'`). A run no worker has taken yet ends at once.
- **Worker died:** `RunWatchdogService` sweeps every minute on each worker's own timer, not in the queue. A `RUNNING`
  run whose heartbeat is 90 s old becomes `INTERRUPTED`, gets an "I got interrupted, here's what I finished" note, gives
  its credits back, turns messages sent into it into the next run, and hands the project on. A run that never had a
  heartbeat only waits for a free worker; it's ended when its job is gone.
- **Credits:** every 10 minutes the same sweep gives back holds left open by runs that ended more than an hour ago
  (`runs/run-holds.ts`, logged as `agent.hold.released`).
- **Deploy:** the worker aborts in-flight runs on shutdown, and they end `INTERRUPTED`.

## Context and compaction

`agent/context/context-builder.ts` builds, in prefix-cache order:

1. system prompt `agent.system.v18.md` plus the lane's addendum (`prompts/system-prompt.ts`); a new project's
   one-reply first build gets `first-build.v4.md` instead (EN14: what to build, the project and kit, honesty), with the
   same design brief and styling fragments, and a store only the store part of the backend reference; later turns get
   the full backend reference only when the project has data (`usesAppData`). On the owner's Supabase it's
   `prompts/backend-text.ts` instead: the guide connected AIs read, or in the chat lane a short note (EB9.4)
2. project block: site settings, the business facts from the project record, and its currency
3. the chat's compaction summary, if any, then the owner's own words from the turns between the summary and the
   lane's window (AGENT-CONTEXT-PLAN AC6: at most about 1.5k tokens; it only grows at its end, so the cache holds)
4. the lane's last 2–3 turns (`convertToModelMessages`, data parts dropped)
5. the new turn: `<site_state>` (page outline, publish/domain, changelog slice, **other chats'** recent
   changes, with the chat's title only when it's the same person's), section refs, notes, the owner's text and images, and the message's text files (CHAT-ATTACHMENTS-PLAN
   FA5: `<attached-file>` in full while together they fit 6k tokens, else each as its outline; the agent reads any part
   with `read_attachment`, which only reads this chat's files). Files from earlier messages are listed by name, never
   re-sent (FA6.1); the router sees only their names (FA5.5).

GLM and DeepSeek cache a repeated prompt prefix by themselves (Anthropic models get `cache_control` marks,
`ai/prompt-cache.ts`), so keeping the stable blocks first is what makes it work. Cost is
priced from token counts in `model-catalog.ts`, so every model is costed the same way.

Two things keep each call's prompt an exact prefix of the next (BUILDER-ENHANCEMENTS J3): the model's reasoning from
earlier steps is never sent back (`ai/reasoning-replay.ts`, wrapped around every agent model in `model.factory.ts`;
Anthropic and Google models keep theirs, their hosts need it), and a pass never changes its tools or tool choice
mid-run (its last step isn't forced to words; the step count ends it). A run's unsaved draft (a refused write, or one
carried from the run before) is shown in the files block as the project's current files, its files first
(`ContextInput.draft`).

Three layers keep a chat inside its budget (`min(model window, AI_MAX_INPUT_TOKENS)`):

1. **Pruning** (`tool-result-pruner.ts`): past `AI_PRUNE_AT`, old tool results become their one-line
   summary for the model. It's free and done in `prepareStep`.
2. **Compaction** (`compaction.service.ts`): past `AI_COMPACT_AT`, before a run, the older runs are summarized
   by the utility model into fixed sections, facts, decisions and unfinished requests first (`prompts/compaction.v3.md`,
   up to 3k tokens, AC1). Runs are never split (`compaction-boundary.ts`), the newest 2 runs are always kept, and
   the kept runs plus the summary fit a quarter of the budget. Between turns, a chat is also summarized once its
   older turns pass 20k tokens or the owner's earlier requests near their cap. The owner's messages go to the summary whole, the
   replies cut to 1,500 characters. A `data-compaction` divider appears in the chat.
3. **Fallback:** if a summary can't be made, the oldest messages are dropped from the model's view until it
   fits.

Persisted messages are never altered. The owner still scrolls the whole chat.

## Tools

The AI's tools (the app tools included) live in `backend/src/chat/tools`, `backend/src/code/tools` and
`backend/src/apps/tools` (unchanged `AgentTool` interface, zod inputs from
`@repo/shared/tools`). `agent/tools/ai-sdk-adapter.ts` turns them into AI SDK tools bound to one run, and
`executeAgentTool` handles everything around a call:

- the approval gate
- a `data-step` row (running, then done or failed, with a plain-words before/after from `describe-change.ts`)
- the preview shimmer (`data-editing-section`)
- the build's phase in code's words (`data-build-status`, BUILDER-ENHANCEMENTS J9: writing, "the first draft had 3
  problems, fixing them, try 2 of 4", saved, checking): emitted by `agent/runner/build-status.ts`, read by the chat's
  live line and the preview's building canvas; a refused write is never shown as done
- `data-page-updated` plus the changelog entry
- cards, options, suggestions and the plan checklist (`update_plan`; on a list the server made, the model only
  moves statuses: `mergePlan`)
- the repeat guard: an identical call (only its own `reason` and `summary` may differ) is refused, told whether it worked or failed (AGENT-QUALITY-PLAN AQ1.4); the
  turn is cut off after two refusals

**What the model sees of a result** (`toToolMessageContent`, AQ1.1–AQ1.2): the result as JSON, with any long
multi-line text (a file, a hint carrying the file, CSS) under it as plain text, so code is copied exactly. Up to
12,000 characters, or the tool's own `maxResultChars` (`read_file` 60,000, `layout_examples` 40,000, `list_records`
30,000, edit tools 24,000). A cut result says how to ask for less.

**Follow-up passes** (the nudges, a planned change's later passes, the finish pass) continue the exact exchange
`stream()` returns (AQ3.1, AQ3.4): what the last step was sent plus everything the model answered, never a restart
from the turn's first message, so their input comes from the provider's prompt cache.

**The follow-through nudge** (`followThroughNudge` in `guardrails.ts`, EN15): a turn asked for a change that saved
none (its reply claims one, it gave up on a refused edit, or it asked instead of acting) gets one nudge, at most one a
turn, continuing its exchange. It replaced three nudge texts and up to two nudges a turn.

**The finish pass** (`runner/stages/finish.ts`, `RunFinish`, BUILDER-ENHANCEMENTS EN15) runs once per run, after the
build: it first finds what's still wrong (after build-lane work only, the site's own problems from
`RunChecks.siteProblems`, with placeholder copy checked in the files the turn changed, a buyer stuck in the
store from `storeJourney`, the owner's checklist items still open, an edit that didn't save when the reply says it's
done, and, after design work, the browser and design review from `reviewSite`, which also describes each reviewed page's layout as it looks, EN17), then
fixes all of it in at most one
pass on the run's conversation (`FINISH_STEPS`, ending once a fix saves; `finishRequest` is the one message). The
browser opens the reviewed pages and tries the store again afterwards, with no model call. What's still open goes
under the reply as "Not done yet" (`notDoneTitles`). It replaced the "finish the site" nudge and its fallback repeat,
two rounds of store fixes, the done gate, the list reminder and the review's own fix pass.

**A new project's first build** (EN14, `RunBuildLoop.runFirstBuild`) is one reply: code has already written the look
(the design pack) and, for a store, the store with its sample products (`stages/store-setup.ts`, EN11); the model
gets a small prompt and `write_files` and `edit_files` (plus `add_records` for a store or app and `verify_project` for
an app), writes its message to the owner and then every file in one `write_files`, and the call stops once that saves
(`stopAfterSave`). A refused write gets one repair on the same conversation. Code ticks the checklist, the finish pass
runs, and the held message is the reply: no summary call (EN15.D4). J8: the reply is only what the model wrote up to
its first tool call (`openingText` from `RunStreamer.stream`), between a code-written status line ("Your app is ready to
try.") and a "Try it" line; a build whose write was refused and never saved says so plainly with what's left and a
Continue option (`continue-first-build`), which resumes the kept draft without planning again (`resumesFirstBuild`). The details form after it is made by code from
the brief's "Owner facts" (`ownerFactsForm` in `planner.ts`), and the run records `first-build.v4` as its prompt
(`promptVersionFor('build', true)`).

**A project on its owner's Supabase** (EXTERNAL-BACKEND-PLAN EB9): `BackendChooser` (`runner/stages/backend-choice.ts`)
says once a turn where the data lives (`built-in`, `supabase` or `none`), and `laneTools` (`runner/lanes.ts`) gives the
lane that backend's tools and no others, so a project's list, and its cached prompt prefix, stays the same from turn to
turn. `RunBackend.prepare` (`runner/stages/backend.ts`) runs `create_backend` before the planner and the build: a turn
that needs the owner first ends there with a `data-backend` card, settled at no cost. Their answer is posted as a normal
message with the option `backend-connected` or `backend-answered` (`BackendContinuation`), which goes straight to the
build lane with the request that waited (`requestBehind`). A first build there is step by step; the seed, sample mode and
the interaction probe are the built-in backend's and don't run.

**Later edits stay small** (EN15): the requirement assessment runs only on feature words (`asksForFeature` in
`lanes.ts`, also for steered messages, whose requirements block is re-sent only then); the app tools, the capabilities
note and the full backend reference only when the project has data or asks for it (`usesAppData` in
`prompts/fragments.ts`: an app, `app/schema.json`, or a requirement beyond pages), not for every account with the apps
flag; a planned change may finish several plan steps in one write.

**The MCP server's tools** (EXTERNAL-BACKEND-PLAN EB9.1, EB9.2): what a connected AI can do with a project, our own chat
can do too, with one implementation each. `sharedTool` (`chat/tools/shared/shared-tool.ts`) runs an `McpToolDef` in a run:
the project is the run's own (no `projectId` to send), the rights are those of the person who sent the message, and what
visitors wrote is marked as data. Each tool's look in the chat is a spec in `backend-chat.tools.ts` or
`project-chat.tools.ts`. `mcp-parity.test.ts` lists the rest: the chat's own tool for the same thing, or why it has none.
A new MCP tool fails that test until it's decided.

**Adding a tool:** write a `@AgentTool()` provider in `backend/src/chat/tools/`, add its input schema to
`packages/shared/src/tools`, and register it in `chat/tools/index.ts`. The worker's `ChatToolsModule` picks
it up. Give it a friendly `label()`: owners see that string, never the tool name.

## Frontend

- `features/agent/transport.ts`: `AgentChatTransport`. Messages are submitted over REST. Streams come from
  `GET …/stream` and reconnect automatically with `Last-Event-ID`, waiting longer each time and giving up after a few
  tries, or at once when refused (4xx). A person may have 5 streams open (one more closes their own oldest) and a project 50
  (one more gets 429); nobody's stream is closed for another person's (`stream/agent-stream.registry.ts`).
- `features/agent/unsent.ts`: a message that didn't reach the server keeps its whole request, so "Send again" sends the
  same id, which the server never runs twice.
- `features/agent/chat-registry.ts`: one AI SDK `Chat` per chat, kept for the page's lifetime so switching
  chats never drops a stream. `onData` feeds `live-store.ts` (preview highlights, "AI is working here",
  top-bar Undo).
- `features/agent/use-agent-chat.ts`: send (steers into a running reply, queues behind another chat), stop,
  approve, cancel a queued message, load older history.
- `features/agent/use-sessions.ts`: the open chat, `?chat=` in the URL, Start fresh (new chat, old one archived).
- `features/agent/components/`: `AgentChatPanel`, `Composer`, `AskDock`, `MessageList`, `MessageView` and `parts/`
  (`StepRow`, `PlanChecklist`, `ApprovalCard`, `CompactionDivider`).
- Every window's preview also listens to `page.updated` on `/events`, so an edit from any chat highlights
  everywhere.

## Debugging a stuck or odd run

```sql
-- what is running / queued for a project
SELECT id, "sessionId", status, "stepCount", "heartbeatAt", error FROM agent_runs
 WHERE "projectId" = '<project>' ORDER BY "queuedAt" DESC LIMIT 10;
```

```bash
# everything the run streamed (kept AGENT_RUN_STREAM_TTL_SECONDS after it ends)
redis-cli XRANGE agent:run:<runId> - +
# force a stale RUNNING run to be reaped: the watchdog does this after 90 s without a heartbeat
```

Worker logs: `agent.run.started|step|finished`, `agent.run.queued|dequeued`, `agent.steer`,
`agent.compaction.done|failed`, `agent.compaction_fallback`, `agent.run.crashed`.

`POST /projects/:id/sessions/:sid/compact` (refused in production) forces a compaction for testing.

A dev-only spike of the SDK assumptions lives in `backend/src/scripts/agent-spike.ts`.
