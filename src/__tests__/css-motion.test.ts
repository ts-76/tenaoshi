import { test, expect } from 'vite-plus/test';
import { inspectMotion, writeMotion } from '../../packages/server/src/css-motion.js';
import { parseStylesheet } from '../../packages/server/src/css-rule-mutations.js';
const file = 'app.css';
const base = '.card { color: teal; }';
const config = {
  selector: '.card',
  duration: 450,
  loop: false,
  name: 'tenaoshi-rise-in',
  easing: 'ease-out',
};
const inspect = (css: string) => inspectMotion(parseStylesheet(css, file), file, '.card');
test('presets are opt-in, respect reduced motion and can be adjusted without duplicate definitions', () => {
  const first = writeMotion(base, file, config);
  expect(first.startsWith(base)).toBe(true);
  expect(first).toContain('@media (prefers-reduced-motion: no-preference)');
  expect(inspect(first).current).toEqual(config);
  const second = writeMotion(first, file, { ...config, loop: true, duration: 2000 });
  expect(second.match(/@keyframes/g)).toHaveLength(1);
  expect(second.match(/@media/g)).toHaveLength(1);
  expect(inspect(second).current).toEqual({ ...config, loop: true, duration: 2000 });
});
test('shared keyframes and other selectors are never rewritten', () => {
  const source = base + '\n@keyframes appear {from{opacity:0}}\n.other {animation:appear 2s}';
  const result = writeMotion(source, file, { ...config, name: 'appear' });
  expect(result.startsWith(source)).toBe(true);
  expect(result.match(/@keyframes/g)).toHaveLength(1);
  expect(inspect(result).current?.name).toBe('appear');
});
test.each([
  base + base,
  base + ' .card {animation:none}',
  base + ' @media (min-width:1px){.card {animation-name:existing}}',
  base + ' @keyframes tenaoshi-rise-in{} @keyframes tenaoshi-rise-in{}',
  base + ' @import "tailwindcss";',
])('protects authored or ambiguous rules in %s', (source) => {
  expect(() => writeMotion(source, file, config)).toThrow();
});
test('rejects unsafe CSS, unknown names, and non-plain targets', () => {
  for (const patch of [
    { selector: '.card,body' },
    { duration: -1 },
    { name: 'unknown' },
    { name: 'a; color:red' },
    { loop: 'yes' },
    { easing: 'ease;}' },
  ])
    expect(() => writeMotion(base, file, { ...config, ...patch })).toThrow();
  for (const path of ['card.module.css', 'card.scss'])
    expect(() => writeMotion(base, path, config)).toThrow();
});
test.each([
  '.other { .card { animation: authored 2s infinite } }',
  '.other { @media (min-width: 1px) { .card { animation: authored 2s } } }',
  '@scope (.other) { .card { animation: authored 2s } }',
])('preserves contextual rules alongside the managed class: %s', (nested) => {
  const source = base + '\n' + nested;
  const saved = writeMotion(source, file, config);
  expect(saved.startsWith(source)).toBe(true);
  expect(inspect(saved).current).toEqual(config);
  expect(writeMotion(saved, file, { ...config, duration: 800 }).startsWith(source)).toBe(true);
});
