# Load tests (B14.3.1)

k6 scripts for the four scenarios BACKEND-PLAN.md calls out. Written but **not run** in this sandbox: there's
no k6 binary here, and a single-node dev Postgres/Redis wouldn't produce a meaningful p95 anyway — run these
against a staging environment sized like production before trusting the numbers.

```sh
# Install k6: https://k6.io/docs/get-started/installation/
BASE_URL=https://staging.example.com k6 run sites-cached-html.js
BASE_URL=https://staging.example.com API_TOKEN=... k6 run page-endpoint.js
BASE_URL=https://staging.example.com API_TOKEN=... k6 run form-submissions.js
BASE_URL=https://staging.example.com API_TOKEN=... k6 run chat-turns.js
```

## chat-turns.js's precondition

That scenario ("50 concurrent chat turns on `FakeLlmProvider` with orchestrator overhead < 100ms per turn")
needs the target `api` process itself booted with `LLM_PROVIDER` swapped for `FakeLlmProvider` — the same
override `backend/test/test-app.ts` uses for integration tests — so a turn's latency reflects the
orchestrator's own overhead instead of a real model's response time. No such flag exists in `main.ts` today;
add a `LOAD_TEST_FAKE_LLM=true` escape hatch (guarded so it can never accidentally ship to production) before
running this one, or run it against a purpose-built load-test deployment that already wires the fake in.
