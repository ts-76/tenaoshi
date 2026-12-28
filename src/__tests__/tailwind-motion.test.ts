import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { contentDigest, MutationService } from '../../packages/server/src/mutation-service.js';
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
  expect(motionPresets(saved, 3)).toContain(settings.name);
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
  expect(writeTailwindMotion(saved, 4, settings)).toBe(saved);
  for (const extra of ['@theme inline {}', '@theme {} @theme {}', '@keyframes tenaoshi-pulse {}'])
    expect(() => writeTailwindMotion(css + extra, 4, settings)).toThrow();
  expect(() =>
    writeTailwindMotion(css, 4, { ...settings, range: { start: 0, end: 90 } }),
  ).toThrow();
});

test.each([3, 4] as const)(
  'v%i reuses identical settings and preserves previous timings',
  (version) => {
    const first = writeTailwindMotion(
      version === 3 ? 'module.exports = {}' : css,
      version,
      settings,
    );
    expect(writeTailwindMotion(first, version, settings)).toBe(first);
    const other = { ...settings, duration: 1400 };
    const second = writeTailwindMotion(first, version, other);
    expect(second).toContain('tenaoshi-pulse 850ms ease-in infinite');
    expect(second).toContain('tenaoshi-pulse-1400ms-ease-in-infinite 1400ms ease-in infinite');
    expect(writeTailwindMotion(second, version, other)).toBe(second);
    expect(() => writeTailwindMotion(first.replace('0.55', '0.25'), version, settings)).toThrow();
  },
);
test('inspect webpack root layout and recheck nested imports on save', async () => {
  const root = mkdtempSync(join(tmpdir(), 'motion-next-'));
  try {
    mkdirSync(join(root, 'app'));
    const put = (name: string, code: string) => writeFileSync(join(root, 'app', name), code);
    put('layout.tsx', "import './globals.css'; export default function Layout(){return <html/>}");
    put('globals.css', css + ' @import "./theme.css";');
    put('theme.css', '@import "./tokens.css";');
    put('tokens.css', '@theme { --color-example: red; }');
    put('page.tsx', 'const a=<div/>;');
    const entry = '_next/static/css/app/layout.css';
    const service = new MutationService(root);
    const first = service.inspectTailwindMotion(entry);
    expect(first.file).toBe(join(service.projectRoot, 'app', 'globals.css'));
    const edits = [
      {
        operationId: 'definition',
        filePath: first.file,
        expectedDigest: first.digest,
        line: 1,
        column: 1,
        change: { type: 'motion-definition', value: { entry, settings } },
      },
      {
        operationId: 'utility',
        filePath: 'app/page.tsx',
        expectedDigest: contentDigest('const a=<div/>;'),
        line: 1,
        column: 9,
        change: { type: 'motion-class', value: settings.name },
      },
    ];
    expect((await service.preview(edits)).success).toBe(true);
    expect(first.motion.available).toContain(settings.name);
    put(
      'tokens.css',
      '@theme { --animate-tenaoshi-pulse: tenaoshi-pulse 1234ms; @keyframes tenaoshi-pulse {to {opacity:0.1}} }',
    );
    expect(service.inspectTailwindMotion(entry).motion.available).not.toContain(settings.name);
    const failed = await service.execute('stale-import', edits);
    expect(failed.success).toBe(false);
    expect(service.inspectTailwindMotion(entry).digest).toBe(first.digest);
    put('layout.tsx', "import './globals.css'; import './second.css'");
    put('second.css', css);
    expect(() => service.inspectTailwindMotion(entry)).toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('reuses formatted v3 frames only when the static values still match', () => {
  const fade = { name: 'tenaoshi-fade-in', duration: 600, easing: 'ease', loop: false };
  const formatted = `module.exports = {
  theme: {
    extend: {
      animation: { 'tenaoshi-fade-in': 'tenaoshi-fade-in 600ms ease' },
      keyframes: { 'tenaoshi-fade-in': { from: { opacity: '0' }, to: { opacity: '1' } } },
    },
  },
};`;
  expect(motionPresets(formatted, 3)).toContain(fade.name);
  expect(writeTailwindMotion(formatted, 3, fade)).toBe(formatted);
  const other = { ...fade, duration: 900 };
  const second = writeTailwindMotion(formatted, 3, other);
  expect(second).toContain('tenaoshi-fade-in-900ms-ease');
  expect(writeTailwindMotion(second, 3, fade)).toBe(second);
  for (const change of [
    "opacity: '0.5'",
    'opacity: getOpacity()',
    "opacity: '0', color: 'red'",
    '...other',
    "opacity: '0', opacity: '0'",
  ]) {
    const edited = formatted.replace("opacity: '0'", change);
    expect(motionPresets(edited, 3)).not.toContain(fade.name);
    expect(() => writeTailwindMotion(edited, 3, other)).toThrow();
  }
});

test('filters preset names found inside imported CSS before proposing a motion', () => {
  const imported = '/* old-tenaoshi-pulse-backup */';
  expect(motionPresets(css, 4)).toContain(settings.name);
  expect(motionPresets(css, 4, imported)).toEqual(
    motionPresets(css, 4).filter((name) => name !== settings.name),
  );
});
