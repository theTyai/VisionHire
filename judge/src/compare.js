/**
 * Is the program's output right? We ignore spaces at the end of lines and blank lines at the end,
 * because students should not lose marks for an extra newline. Everything else must match exactly.
 */
export function sameOutput(actual, expected) {
  return normalise(actual) === normalise(expected);
}

function normalise(s) {
  return s
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n+$/, '');
}
