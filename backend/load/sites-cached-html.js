import http from 'k6/http';
import { check } from 'k6';

// B14.3.1: the sites host serves cached HTML at 500 RPS per instance with p95 < 50ms. `TARGET_HOST` should
// be a published test project's live hostname.
const BASE_URL = __ENV.BASE_URL || 'http://localhost:3001';
const TARGET_HOST = __ENV.TARGET_HOST || 'load-test.lvh.me';

export const options = {
  scenarios: {
    cached_html: {
      executor: 'constant-arrival-rate',
      rate: 500,
      timeUnit: '1s',
      duration: '2m',
      preAllocatedVUs: 100,
      maxVUs: 300,
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<50'],
    http_req_failed: ['rate<0.01'],
  },
};

export default function () {
  const response = http.get(BASE_URL, { headers: { Host: TARGET_HOST } });
  check(response, { 'status is 200': (r) => r.status === 200 });
}
