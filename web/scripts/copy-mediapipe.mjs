// Copies the face-detection engine (MediaPipe, about 14 MB) from node_modules into public/,
// so the site serves it itself and never depends on an outside CDN during an exam.
// Runs by itself before `npm run dev` and `npm run build`.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

// npm workspaces keep packages in the root node_modules; a plain install keeps them here.
const candidates = ['node_modules', '../node_modules'].map((d) => path.resolve(d, '@mediapipe/tasks-vision/wasm'));
const from = candidates.find((d) => existsSync(d));
if (!from) throw new Error('Run npm install first: @mediapipe/tasks-vision is missing.');
const to = path.resolve('public/mediapipe/wasm');
mkdirSync(to, { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'vision_wasm_module_internal.js', 'vision_wasm_module_internal.wasm']) {
  if (!existsSync(path.join(to, f))) copyFileSync(path.join(from, f), path.join(to, f));
}
