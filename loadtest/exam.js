// k6 load test: 300 students sign in, start the exam, save an answer every 2 seconds, then submit.
// Run against a test copy of the real servers, never during a real exam:
//   k6 run -e BASE=https://exam.example.org -e CODE=LOAD01 loadtest/exam.js
// Create the accounts and the exam first with: npm run loadtest:seed --workspace server
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend, Rate } from 'k6/metrics';

const BASE = __ENV.BASE || 'http://localhost:4000';
const STUDENTS = Number(__ENV.STUDENTS || 300);
const MINUTES = Number(__ENV.MINUTES || 10);
const saveTime = new Trend('save_ms', true);
const saveFailed = new Rate('save_failed');

export const options = {
  scenarios: {
    exam: { executor: 'per-vu-iterations', vus: STUDENTS, iterations: 1, maxDuration: `${MINUTES + 10}m` },
  },
  thresholds: {
    save_failed: ['rate<0.001'],          // fewer than 1 in 1,000 saves may fail
    save_ms: ['p(95)<300'],               // 95% of saves within 300 ms
    http_req_failed: ['rate<0.01'],
  },
};

const json = (body) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export default function () {
  const n = __VU;
  const jar = http.cookieJar();
  // Spread sign-ins over 60 seconds, as happens when a waiting room opens early.
  sleep(Math.random() * 60);
  const login = http.post(`${BASE}/api/auth/login`, JSON.stringify({ email: `load${n}@loadtest.local`, password: 'loadtest-password' }), { headers: { 'content-type': 'application/json' } });
  if (!check(login, { 'signed in': (r) => r.status === 200 })) return;

  const list = http.get(`${BASE}/api/assessments`).json('assessments');
  const exam = list.find((a) => a.title === 'Load test exam');
  const start = http.post(`${BASE}/api/assessments/${exam.id}/start`, '{}', { headers: { 'content-type': 'application/json' } });
  check(start, { started: (r) => r.status === 200 || r.status === 201 });
  const attemptId = start.json('attemptId');
  const open = http.post(`${BASE}/api/attempts/${attemptId}/open`, '{}', { headers: { 'content-type': 'application/json' } }).json();
  const device = open.attempt.deviceNo;
  const paper = open.paper.filter((q) => q.type !== 'CODING');

  let version = Date.now();
  const until = Date.now() + MINUTES * 60_000;
  let i = 0;
  while (Date.now() < until) {
    const q = paper[i++ % paper.length];
    const option = q.options[Math.floor(Math.random() * q.options.length)];
    const res = http.put(`${BASE}/api/attempts/${attemptId}/answers/${q.id}`, JSON.stringify({ device, version: ++version, selected: [option.id] }), { headers: { 'content-type': 'application/json' } });
    saveTime.add(res.timings.duration);
    saveFailed.add(res.status !== 200);
    if (i % 8 === 0) http.get(`${BASE}/api/attempts/${attemptId}/state`); // the 15-second check-in
    sleep(2);
  }
  const done = http.post(`${BASE}/api/attempts/${attemptId}/submit`, JSON.stringify({ device }), { headers: { 'content-type': 'application/json' } });
  check(done, { submitted: (r) => r.status === 200 });
  jar.clear(BASE);
}
