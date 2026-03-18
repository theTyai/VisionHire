import type { Language } from '../../lib/types';

// The code a student sees when they first open the editor.
export const STARTERS: Record<Language, string> = {
  C: '#include <stdio.h>\n\nint main(void) {\n    // Read input from stdin, print the answer to stdout.\n    return 0;\n}\n',
  CPP: '#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n    // Read input from stdin, print the answer to stdout.\n    return 0;\n}\n',
  JAVA: 'import java.util.*;\nimport java.io.*;\n\n// The class must be called Main.\npublic class Main {\n    public static void main(String[] args) throws IOException {\n        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));\n        // Read input, print the answer.\n    }\n}\n',
  PYTHON: 'import sys\n\ndef main():\n    data = sys.stdin.read().split()\n    # Read input, print the answer.\n\nmain()\n',
  JAVASCRIPT: "// Node.js. Read all of stdin, print with console.log.\nconst data = require('fs').readFileSync(0, 'utf8').trim().split(/\\s+/);\n\n// Read input, print the answer.\n",
};

/** True if the code is empty or still exactly a starter template (so it doesn't count as an answer). */
export const isStarter = (code: string | null | undefined) => !code?.trim() || Object.values(STARTERS).includes(code);
