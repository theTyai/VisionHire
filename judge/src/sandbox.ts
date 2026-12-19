// A thin wrapper around `isolate`, the sandbox used by programming olympiads (IOI).
// Each program runs in its own "box": no network, its own empty filesystem view,
// limited CPU time, wall time, memory (cgroups), processes and output size.
// We never run student code outside it. There is deliberately no "unsafe" mode.
import { execFile } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ISOLATE = process.env.ISOLATE_BIN ?? 'isolate';

export type Meta = {
  status?: 'RE' | 'SG' | 'TO' | 'XX';
  time?: number;        // CPU seconds
  'time-wall'?: number;
  'cg-mem'?: number;    // KB
  'max-rss'?: number;   // KB
  'cg-oom-killed'?: number;
  exitcode?: number;
  exitsig?: number;
  message?: string;
};

export function parseMeta(text: string): Meta {
  const meta: Record<string, string | number> = {};
  for (const line of text.split('\n')) {
    const i = line.indexOf(':');
    if (i < 0) continue;
    const key = line.slice(0, i);
    const value = line.slice(i + 1);
    meta[key] = /^-?[\d.]+$/.test(value) ? Number(value) : value;
  }
  return meta as Meta;
}

export type RunLimits = {
  timeMs: number;
  memoryMb: number;
  processes: number;
  outputKb?: number;
  stdinFile?: string;  // inside the box
};

export type RunResult = { meta: Meta; stdout: string; stderr: string };

export class Box {
  private dir = '';
  constructor(public id: number) {}

  /** Creates a fresh, empty box. Anything a previous program left behind is gone. */
  async init() {
    await run(ISOLATE, ['--cg', `--box-id=${this.id}`, '--cleanup']).catch(() => {});
    const { stdout } = await run(ISOLATE, ['--cg', `--box-id=${this.id}`, '--init']);
    this.dir = path.join(stdout.trim(), 'box');
  }

  async cleanup() {
    await run(ISOLATE, ['--cg', `--box-id=${this.id}`, '--cleanup']).catch(() => {});
  }

  write(name: string, content: string) {
    return writeFile(path.join(this.dir, name), content);
  }

  async read(name: string, maxBytes = 1 << 20): Promise<string> {
    try {
      const buf = await readFile(path.join(this.dir, name));
      return buf.subarray(0, maxBytes).toString('utf8');
    } catch {
      return '';
    }
  }

  /** Runs one command inside the box with the given limits. */
  async exec(command: string[], limits: RunLimits): Promise<RunResult> {
    const metaFile = `/tmp/vc-judge-meta-${this.id}.txt`;
    await rm(metaFile, { force: true });
    const seconds = limits.timeMs / 1000;
    const args = [
      '--cg', `--box-id=${this.id}`,
      `--time=${seconds}`,
      `--wall-time=${seconds * 3 + 1}`,       // stops programs that sleep or wait forever
      `--extra-time=0.2`,
      `--cg-mem=${limits.memoryMb * 1024}`,   // KB, counted by the kernel for the whole box
      `--processes=${limits.processes}`,
      `--fsize=${limits.outputKb ?? 65536}`,  // biggest file the program may write, KB
      '--open-files=64',
      '-E', 'PATH=/usr/local/bin:/usr/bin:/bin', '-E', 'HOME=/box',
      `--meta=${metaFile}`,
      `--stdout=stdout.txt`, `--stderr=stderr.txt`,
      ...(limits.stdinFile ? [`--stdin=${limits.stdinFile}`] : []),
      '--run', '--', ...command,
    ];
    try {
      await run(ISOLATE, args, { maxBuffer: 1 << 20 });
    } catch (err) {
      // isolate exits with 1 when the program failed (that is a normal verdict) and 2+ on its own errors.
      const code = (err as { code?: number }).code;
      if (code !== 1) throw new Error(`isolate failed (exit ${code}): ${(err as Error).message}`);
    }
    const meta = parseMeta(await readFile(metaFile, 'utf8').catch(() => 'status:XX\n'));
    return { meta, stdout: await this.read('stdout.txt', 8 << 20), stderr: await this.read('stderr.txt', 64 << 10) };
  }
}
