import { expect, test } from 'vite-plus/test';
import {
  motionPresets,
  tailwindEntry,
  writeTailwindMotion,
} from '../../packages/server/src/tailwind-motion.js';

const settings = { name: 'tenaoshi-pulse', duration: 850, loop: true, easing: 'ease-in' };
const css = '@import "tailwindcss";';
test('Tailwind motion recognizes explicit, unprefixed entries', () => {
  expect(tailwindEntry(css)).toBe(4);
  expect(tailwindEntry('@tailwind utilities;')).toBe(3);
  for (const source of [
    '@import "tailwindcss" prefix(tw);',
    '@tailwind utilities; @config "other.js";',
    '.app {}',
  ])
    expect(tailwindEntry(source)).toBeUndefined();
});
test.each([
  'module.exports = {}',
  'export default {theme:{extend:{colors:{primary:"red"}}}} satisfies Config',
  'export default {theme:{extend:{animation:{other:"spin 1s"}, keyframes:{spin:{}}}}}',
])('appends without evaluating static v3 maps %s', (source) => {
  const saved = writeTailwindMotion(source, 3, settings);
  expect(saved).toContain('tenaoshi-pulse 850ms ease-in infinite');
  expect(saved).toContain('"50%":{"opacity":"0.55"}');
  expect(motionPresets(saved, 3)).not.toContain(settings.name);
  expect(motionPresets(saved, 3)).toContain('tenaoshi-rise-in');
  if (source.includes('other')) expect(saved).toContain('other:"spin 1s"');
});
test.each([
  'export default makeConfig()',
  'module.exports = {theme:{...other}}',
  'export default {theme:{extend:{animation:load()}}}',
  'export default {theme:{extend:{keyframes:{"tenaoshi-pulse":{}}}}}',
  'export default {prefix:"ui-"}',
])('protects dynamic and conflicting v3 maps %s', (source) => {
  expect(() => writeTailwindMotion(source, 3, settings)).toThrow();
});
test('v4 appends definitions without replacing existing keyframes or tokens', () => {
  const saved = writeTailwindMotion(css + ' @theme { --color-brand:red }', 4, settings);
  expect(saved).toContain('--color-brand:red');
  expect(saved).toContain('--animate-tenaoshi-pulse: tenaoshi-pulse 850ms ease-in infinite');
  expect(() => writeTailwindMotion(saved, 4, settings)).toThrow();
  for (const extra of ['@theme inline {}', '@theme {} @theme {}', '@keyframes tenaoshi-pulse {}'])
    expect(() => writeTailwindMotion(css + extra, 4, settings)).toThrow();
  expect(() =>
    writeTailwindMotion(css, 4, { ...settings, range: { start: 0, end: 90 } }),
  ).toThrow();
});
