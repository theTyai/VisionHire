// The judge program. Runs on its own server (decision D8), with no database password.
// Each worker: ask the backend for a submission -> judge it in its own sandbox box -> report back.
import os from 'node:os';
import { judge, type Job } from './judge.js';
import { Box } from './sandbox.js';

const API = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const TOKEN = process.env.JUDGE_TOKEN ?? '';
const NAME = process.env.JUDGE_NAME ?? os.hostname();
const WORKERS = Number(process.env.JUDGE_WORKERS ?? Math.max(1, os.cpus().length - 2));
const BOX_START = Number(process.env.JUDGE_BOX_START ?? 0);

if (TOKEN.length < 16) {
  console.error('Set JUDGE_TOKEN in judge/.env (the same value as in server/.env).');
  process.exit(1);
}
if (process.platform !== 'linux') {
  console.error('The judge needs Linux with isolate installed. See docs/judge.md.');
  process.exit(1);
}

const headers = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', 'x-judge-name': NAME };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let stopping = false;

async function claim(): Promise<Job | null> {
  const res = await fetch(`${API}/api/judge/claim`, { method: 'POST', headers, body: '{}' });
  if (res.status === 204) return null;
  if (!res.ok) throw new Error(`claim failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as Job;
}

async function report(id: string, result: unknown) {
  // Retry a few times: a verdict is too valuable to drop because of a network blip.
  for (let i = 0; i < 5; i++) {
    try {
      const res = await fetch(`${API}/api/judge/result/${id}`, { method: 'POST', headers, body: JSON.stringify(result) });
      if (res.ok || res.status === 409) return;
      console.error(`report ${id}: ${res.status} ${await res.text()}`);
    } catch (err) {
      console.error(`report ${id} failed, retrying:`, (err as Error).message);
    }
    await sleep(1000 * 2 ** i);
  }
}

async function worker(n: number) {
  const box = new Box(BOX_START + n);
  let idle = 250;
  while (!stopping) {
    let job: Job | null = null;
    try {
      job = await claim();
    } catch (err) {
      console.error(`worker ${n}:`, (err as Error).message);
      await sleep(3000);
      continue;
    }
    if (!job) {
      await sleep(idle);
      idle = Math.min(idle * 2, 2000); // ask less often when there is nothing to do
      continue;
    }
    idle = 250;
    const started = Date.now();
    try {
      const result = await judge(job, box);
      await report(job.id, result);
      const summary = result.compileError ? 'compile error' : result.tests.map((t) => t.verdict[0]).join('');
      console.log(`worker ${n}: ${job.id} ${job.language} ${summary} in ${Date.now() - started} ms`);
    } catch (err) {
      // A judge problem, not the student's. Leave it; the lease runs out and it is retried (max 3 times).
      console.error(`worker ${n}: judging ${job.id} failed:`, err);
      await sleep(2000);
    }
  }
}

process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });
console.log(`Judge "${NAME}" starting ${WORKERS} worker(s) against ${API}`);
await Promise.all(Array.from({ length: WORKERS }, (_, i) => worker(i)));
console.log('Judge stopped.');
