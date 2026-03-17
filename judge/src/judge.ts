// Judges one submission: compile once, then run each test inside a fresh sandbox run.
import { sameOutput } from './compare.js';
import { LANGUAGES, type Language } from './languages.js';
import type { Box, Meta } from './sandbox.js';

export type Job = {
  id: string; claimId: string; language: Language; code: string; sampleOnly: boolean;
  timeLimitMs: number; memoryLimitMb: number;
  // expected is null for "Run with my input": there is nothing to compare, the student just sees the output.
  tests: { input: string; expected: string | null; sample: boolean }[];
};

export type Verdict = 'ACCEPTED' | 'WRONG_ANSWER' | 'RUNTIME_ERROR' | 'TIME_LIMIT' | 'MEMORY_LIMIT' | 'JUDGE_ERROR';
export type TestResult = { verdict: Verdict; timeMs?: number; memoryKb?: number; output?: string };
export type JobResult = { claimId: string; compileError: boolean; compileOutput?: string; tests: TestResult[] };

/** Decision D5: after this many time-outs, the remaining tests count as failed without running. */
export const MAX_TIMEOUTS = 3;

export function verdictFromMeta(meta: Meta, memoryLimitKb: number): Verdict | null {
  if (meta['cg-oom-killed'] || (meta['cg-mem'] ?? 0) > memoryLimitKb) return 'MEMORY_LIMIT';
  if (meta.status === 'TO') return 'TIME_LIMIT';
  if (meta.status === 'SG' || meta.status === 'RE') return 'RUNTIME_ERROR';
  if (meta.status === 'XX') return 'JUDGE_ERROR';
  return null; // ran normally; compare the output
}

export async function judge(job: Job, box: Box): Promise<JobResult> {
  const lang = LANGUAGES[job.language];
  if (!lang) return { claimId: job.claimId, compileError: true, compileOutput: 'Unknown language.', tests: [] };
  await box.init();
  try {
    await box.write(lang.file, job.code);
    if (lang.compile) {
      // Compilers get generous limits, but still run inside the box.
      const c = await box.exec(lang.compile, { timeMs: 15000, memoryMb: 1024, processes: 64, outputKb: 262144 });
      if (c.meta.status) {
        const why = c.meta.status === 'TO' ? 'Compilation took too long.\n' : '';
        return { claimId: job.claimId, compileError: true, compileOutput: (why + c.stderr + c.stdout).slice(0, 20000), tests: [] };
      }
    }
    const timeMs = job.timeLimitMs * lang.timeFactor + lang.extraTimeMs;
    const memoryMb = job.memoryLimitMb + lang.extraMemoryMb;
    const results: TestResult[] = [];
    let timeouts = 0;
    for (const test of job.tests) {
      if (timeouts >= MAX_TIMEOUTS) {
        results.push({ verdict: 'TIME_LIMIT' });
        continue;
      }
      await box.write('input.txt', test.input);
      const r = await box.exec(lang.run(job.memoryLimitMb), { timeMs, memoryMb, processes: lang.processes, stdinFile: 'input.txt' });
      let verdict = verdictFromMeta(r.meta, memoryMb * 1024);
      if (!verdict) verdict = test.expected === null || sameOutput(r.stdout, test.expected) ? 'ACCEPTED' : 'WRONG_ANSWER';
      if (verdict === 'TIME_LIMIT') timeouts++;
      results.push({
        verdict,
        timeMs: Math.round((r.meta.time ?? 0) * 1000),
        memoryKb: r.meta['cg-mem'] ?? r.meta['max-rss'],
        // Output is only shown back for sample tests, so students never see hidden expected answers.
        output: test.sample ? (r.stdout.slice(0, 2000) + (r.stderr ? `\n--- stderr ---\n${r.stderr.slice(0, 1000)}` : '')).slice(0, 4000) : undefined,
      });
    }
    return { claimId: job.claimId, compileError: false, tests: results };
  } finally {
    await box.cleanup();
  }
}
