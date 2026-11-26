// PIN rules, shared by the Worker and the app: 6 to 8 digits, and not one of the easy ones people try first
// (repeats, runs, mirrored or repeated patterns, keypad shapes). Returns what's wrong with it, or null.
const COMMON = new Set([
  '102030', '100200', '112358', '123654', '135790', '147258', '147369', '147852', '159357', '159753', '246810', '258369',
  '258456', '314159', '321654', '357159', '456123', '520131', '741852', '753951', '789123', '789456', '852456', '963852',
]);

export function pinProblem(pin) {
  const s = String(pin ?? '');
  if (!/^\d{6,8}$/.test(s)) return 'PIN must be 6 to 8 digits';
  const d = [...s.replace(/(\d)\1+/g, '$1')].map(Number); // 112233 -> 123
  const run = (step) => d.every((x, i) => !i || x === (d[i - 1] + step) % 10); // 123456, 654321, 890123
  if (new Set(s).size < 3 || run(1) || run(9) || /^(\d{2,4})\1+$/.test(s) || s === [...s].reverse().join('') || COMMON.has(s)) {
    return 'That PIN is too easy to guess. Avoid repeats, runs like 123456 and common PINs.';
  }
  return null;
}
