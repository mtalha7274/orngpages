import http from 'k6/http';
import { check } from 'k6';

// B14.3.1: GET /page p95 < 150ms. `PROJECT_ID`/`API_TOKEN` should belong to a real seeded test project.
const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const PROJECT_ID = __ENV.PROJECT_ID;
const API_TOKEN = __ENV.API_TOKEN;

export const options = {
  scenarios: {
    page_read: {
      executor: 'constant-vus',
      vus: 20,
      duration: '1m',
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<150'],
    http_req_failed: ['rate<0.01'],
  },
};

export default function () {
  if (!PROJECT_ID || !API_TOKEN) {
    throw new Error('Set PROJECT_ID and API_TOKEN env vars before running this script.');
  }
  const response = http.get(`${BASE_URL}/api/v1/projects/${PROJECT_ID}/page`, {
    headers: { Authorization: `Bearer ${API_TOKEN}` },
  });
  check(response, { 'status is 200': (r) => r.status === 200 });
}
