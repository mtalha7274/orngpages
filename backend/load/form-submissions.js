import http from 'k6/http';
import { check } from 'k6';

// B14.3.1: bursts of 50 form submissions/sec against a published test project's contact form.
const BASE_URL = __ENV.BASE_URL || 'http://localhost:3001';
const TARGET_HOST = __ENV.TARGET_HOST || 'load-test.lvh.me';
const FORM_KEY = __ENV.FORM_KEY || 'contact';

export const options = {
  scenarios: {
    form_burst: {
      executor: 'ramping-arrival-rate',
      startRate: 0,
      timeUnit: '1s',
      preAllocatedVUs: 60,
      maxVUs: 150,
      stages: [
        { target: 50, duration: '10s' },
        { target: 50, duration: '20s' },
        { target: 0, duration: '10s' },
      ],
    },
  },
  thresholds: {
    // The rate limiter and spam defenses (B11.1) legitimately reject some of these — this measures that the
    // server stays up and fast under the burst, not that every submission is accepted.
    http_req_duration: ['p(95)<500'],
  },
};

export default function () {
  const body = {
    formKey: FORM_KEY,
    name: 'Load Test',
    email: `load-${__VU}-${__ITER}@example.com`,
    phone: '',
    message: 'Load test submission',
    company: '', // honeypot, left empty
    _t: String(Date.now() - 5000), // clears the time-trap
  };
  const response = http.post(`${BASE_URL}/_forms/contact`, JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json', Host: TARGET_HOST },
  });
  check(response, { 'did not 5xx': (r) => r.status < 500 });
}
