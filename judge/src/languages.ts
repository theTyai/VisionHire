// How to compile and run each language inside the sandbox.
// Java and Python are slower than C and C++, so they get more time (a common contest rule).
export type Language = 'C' | 'CPP' | 'JAVA' | 'PYTHON' | 'JAVASCRIPT';

export type LanguageSpec = {
  file: string;
  compile?: string[];
  run: (memoryMb: number) => string[];
  timeFactor: number;    // multiply the question's time limit
  extraTimeMs: number;   // then add this
  processes: number;     // how many processes/threads the program may start
  extraMemoryMb: number; // memory the runtime itself needs on top of the limit
};

export const LANGUAGES: Record<Language, LanguageSpec> = {
  C: {
    file: 'main.c',
    compile: ['/usr/bin/gcc', '-O2', '-std=c17', '-pipe', '-o', 'main', 'main.c', '-lm'],
    run: () => ['./main'],
    timeFactor: 1, extraTimeMs: 0, processes: 1, extraMemoryMb: 0,
  },
  CPP: {
    file: 'main.cpp',
    compile: ['/usr/bin/g++', '-O2', '-std=c++17', '-pipe', '-o', 'main', 'main.cpp'],
    run: () => ['./main'],
    timeFactor: 1, extraTimeMs: 0, processes: 1, extraMemoryMb: 0,
  },
  JAVA: {
    file: 'Main.java',
    compile: ['/usr/bin/javac', '-encoding', 'UTF-8', '-J-Xmx512m', 'Main.java'],
    run: (mb) => ['/usr/bin/java', `-Xmx${mb}m`, '-Xss64m', '-XX:+UseSerialGC', '-XX:TieredStopAtLevel=1', 'Main'],
    timeFactor: 2, extraTimeMs: 1000, processes: 64, extraMemoryMb: 192,
  },
  PYTHON: {
    file: 'main.py',
    compile: [process.env.PYTHON_BIN ?? '/usr/bin/python3', '-c', "import py_compile,sys; py_compile.compile('main.py', doraise=True)"],
    run: () => [process.env.PYTHON_BIN ?? '/usr/bin/python3', '-S', 'main.py'],
    timeFactor: 3, extraTimeMs: 0, processes: 1, extraMemoryMb: 32,
  },
  // Node.js. "Compiling" is only a syntax check, so a typo shows as a compile error, not a crash.
  // Node starts a few helper threads of its own, so it needs more than one process slot.
  JAVASCRIPT: {
    file: 'main.js',
    compile: [process.env.NODE_BIN ?? '/usr/bin/node', '--check', 'main.js'],
    run: (mb) => [process.env.NODE_BIN ?? '/usr/bin/node', `--max-old-space-size=${mb}`, 'main.js'],
    timeFactor: 2, extraTimeMs: 200, processes: 16, extraMemoryMb: 64,
  },
};
