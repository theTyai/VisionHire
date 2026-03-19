// Judges one submission: compile once, then run each test inside a fresh sandbox run.
import { sameOutput } from './compare.js';
import { LANGUAGES } from './languages.js';

/** Decision D5: after this many time-outs, the remaining tests count as failed without running. */
export const MAX_TIMEOUTS = 3;

export function verdictFromMeta(meta, memoryLimitKb) {
  if (meta['cg-oom-killed'] || (meta['cg-mem'] ?? 0) > memoryLimitKb) return 'MEMORY_LIMIT';
  if (meta.status === 'TO') return 'TIME_LIMIT';
  if (meta.status === 'SG' || meta.status === 'RE') return 'RUNTIME_ERROR';
  if (meta.status === 'XX') return 'JUDGE_ERROR';
  return null; // ran normally; compare the output
}

export async function judge(job, box) {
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
    const results = [];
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
