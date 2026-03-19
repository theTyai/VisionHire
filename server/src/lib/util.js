import { randomInt } from 'node:crypto';

/** Fisher–Yates shuffle using a secure random source. Returns a new array. */
export function shuffle(items) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Join codes avoid look-alike characters (0/O, 1/I/L).
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function makeCode(length = 6) {
  let s = '';
  for (let i = 0; i < length; i++) s += CODE_CHARS[randomInt(CODE_CHARS.length)];
  return s;
}

export function makePassword() {
  // e.g. "VC-7KQ2-M9XP": easy to read out loud, about 50 bits of randomness.
  return `VC-${makeCode(4)}-${makeCode(4)}`;
}

export const toNum = (v) => (v == null ? 0 : Number(v));
/** Round to 2 decimals and return as a string, the way numeric columns store it. */
export const money = (n) => (Math.round(n * 100) / 100).toFixed(2);
