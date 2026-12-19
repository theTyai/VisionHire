import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sameOutput } from '../src/compare.js';
import { judge, verdictFromMeta, type Job } from '../src/judge.js';
import { parseMeta, type Box, type RunLimits, type RunResult } from '../src/sandbox.js';

describe('output comparison', () => {
  it('ignores trailing spaces and final newlines only', () => {
    expect(sameOutput('5 \n', '5')).toBe(true);
    expect(sameOutput('1\r\n2\r\n\n', '1\n2')).toBe(true);
    expect(sameOutput('1 2', '1  2')).toBe(false);
    expect(sameOutput('', '0')).toBe(false);
  });
});

describe('isolate meta file', () => {
  it('parses and maps verdicts', () => {
    const m = parseMeta('time:0.012\ntime-wall:0.050\ncg-mem:2048\nstatus:TO\nmessage:Time limit exceeded\n');
    expect(m.time).toBe(0.012);
    expect(verdictFromMeta(m, 262144)).toBe('TIME_LIMIT');
    expect(verdictFromMeta(parseMeta('cg-oom-killed:1\nstatus:SG\n'), 262144)).toBe('MEMORY_LIMIT');
    expect(verdictFromMeta(parseMeta('status:RE\nexitcode:1\n'), 262144)).toBe('RUNTIME_ERROR');
    expect(verdictFromMeta(parseMeta('time:0.1\n'), 262144)).toBeNull();
  });
});

/**
 * TEST ONLY. Runs commands in a temporary folder with a timeout, so the judging logic
 * (compile, run each test, compare, stop after 3 time-outs) can be tested on a machine without isolate.
 * It is NOT a sandbox and is not available to the real judge.
 */
class FolderBox implements Pick<Box, 'init' | 'cleanup' | 'write' | 'read' | 'exec'> {
  dir = '';
  id = 0;
  async init() { this.dir = await mkdtemp(path.join(tmpdir(), 'vc-judge-test-')); }
  async cleanup() { await rm(this.dir, { recursive: true, force: true }); }
  write(name: string, content: string) { return writeFile(path.join(this.dir, name), content); }
  async read(name: string) { return readFile(path.join(this.dir, name), 'utf8').catch(() => ''); }
  exec(command: string[], limits: RunLimits): Promise<RunResult> {
    return new Promise((resolve) => {
      const started = Date.now();
      const child = execFile(command[0], command.slice(1), { cwd: this.dir, timeout: limits.timeMs, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
        const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number }) | null;
        const status = !e ? undefined : e.killed ? 'TO' : 'RE';
        resolve({ meta: { status, time: (Date.now() - started) / 1000 }, stdout, stderr });
      });
      if (limits.stdinFile) readFile(path.join(this.dir, limits.stdinFile)).then((b) => { child.stdin?.end(b); });
      else child.stdin?.end();
    });
  }
}

const job = (over: Partial<Job>): Job => ({
  id: 'x', claimId: 'c', language: 'PYTHON', code: '', sampleOnly: false, timeLimitMs: 1000, memoryLimitMb: 256,
  tests: [
    { input: '1 2\n', expected: '3\n', sample: true },
    { input: '5 5\n', expected: '10\n', sample: false },
  ],
  ...over,
});
const box = () => new FolderBox() as unknown as Box;

describe('judging (with a test-only folder runner)', () => {
  it('accepts a correct C++ program', async () => {
    const r = await judge(job({ language: 'CPP', code: '#include <iostream>\nint main(){long long a,b;std::cin>>a>>b;std::cout<<a+b<<"\\n";}' }), box());
    expect(r.compileError).toBe(false);
    expect(r.tests.map((t) => t.verdict)).toEqual(['ACCEPTED', 'ACCEPTED']);
    expect(r.tests[0].output).toContain('3');
    expect(r.tests[1].output).toBeUndefined(); // hidden test output is never sent back
  });

  it('reports compilation errors', async () => {
    const r = await judge(job({ language: 'C', code: 'int main( { return 0; }' }), box());
    expect(r.compileError).toBe(true);
    expect(r.compileOutput).toMatch(/error/);
  });

  it('wrong answers and runtime errors', async () => {
    const r = await judge(job({ code: 'a,b=map(int,input().split())\nif a==5: raise SystemExit(3)\nprint(a*b)' }), box());
    expect(r.tests.map((t) => t.verdict)).toEqual(['WRONG_ANSWER', 'RUNTIME_ERROR']);
  });

  it('stops running after three time-outs (D5)', async () => {
    const tests = Array.from({ length: 5 }, () => ({ input: '', expected: '', sample: false }));
    const r = await judge(job({ language: 'PYTHON', code: 'while True: pass', timeLimitMs: 100, tests }), box());
    expect(r.tests.map((t) => t.verdict)).toEqual(Array(5).fill('TIME_LIMIT'));
    expect(r.tests.slice(3).every((t) => t.timeMs === undefined)).toBe(true); // last two never ran
  });
});
