import http from 'k6/http';
import { check, sleep } from 'k6';

// B14.3.1: 50 concurrent chat turns on `FakeLlmProvider` with orchestrator overhead < 100ms per turn. See
// ./README.md — the target `api` process must be booted with the fake LLM provider wired in, or this
// measures real model latency instead of the orchestrator's own overhead.
const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const PROJECT_ID = __ENV.PROJECT_ID;
const API_TOKEN = __ENV.API_TOKEN;

export const options = {
  scenarios: {
    concurrent_turns: {
      executor: 'constant-vus',
      vus: 50,
      duration: '1m',
    },
  },
  thresholds: {
    // The fake provider itself responds instantly, so nearly all of this is orchestrator overhead.
    http_req_duration: ['p(95)<100'],
    http_req_failed: ['rate<0.01'],
  },
};

export default function () {
  if (!PROJECT_ID || !API_TOKEN) {
    throw new Error('Set PROJECT_ID and API_TOKEN env vars before running this script.');
  }
  const response = http.post(
    `${BASE_URL}/api/v1/projects/${PROJECT_ID}/chat/turns`,
    JSON.stringify({ message: 'What sections does my site have?' }),
    { headers: { Authorization: `Bearer ${API_TOKEN}`, 'Content-Type': 'application/json' } },
  );
  check(response, { 'turn started': (r) => r.status === 200 || r.status === 201 });
  sleep(1);
}
