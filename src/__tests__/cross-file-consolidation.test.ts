import { expect, test } from 'vite-plus/test';
import { planCrossFileConsolidation } from '../../packages/token-discovery/src/cross-file-consolidation.js';
const target = { file: 'ui/Badge.tsx', left: 'Badge', right: 'Label', rightFile: 'old/Label.tsx' };
const sample = [
  { file: target.file, code: 'export function Badge({text}:{text:string}){return <i>{text}</i>}' },
  {
    file: target.rightFile,
    code: 'export default function Label({text}:{text:string}){return <i>{text}</i>}',
  },
  {
    file: 'App.tsx',
    code: 'import Legacy from "./old/Label"; export function App(){return <Legacy text="ok"/>}',
  },
];
test('preserve local aliases and old default export while replacing duplicate implementation', () => {
  const result = planCrossFileConsolidation(sample, target);
  expect(result.replacements).toBe(1);
  expect(result.changes.map((c) => c.content)).toEqual([
    'export { Badge as default } from "../ui/Badge";',
    'import { Badge as Legacy } from "./ui/Badge"; export function App(){return <Legacy text="ok"/>}',
  ]);
});
test('named exports forward to canonical default and type-only imports stay intact', () => {
  const sources = sample.map(({ file, code }) => ({
    file,
    code: code
      .replace('export function Badge', 'export default function Badge')
      .replace('export default function Label', 'export function Label')
      .replace(
        'import Legacy',
        'import type { Label } from "./old/Label"; import { Label as Legacy }',
      ),
  }));
  const result = planCrossFileConsolidation(sources, target);
  expect(result.changes[0].content).toBe('export { default as Label } from "../ui/Badge";');
  expect(result.changes[1].content).toContain(
    'import type { Label } from "./old/Label"; import { default as Legacy } from "./ui/Badge";',
  );
});
test('refuse differing contracts, module effects, captured globals or sibling ambiguity', () => {
  for (const code of ['import "./style.css";', '"use client";', 'const x=0;', '// @jsx foo\n']) {
    expect(() =>
      planCrossFileConsolidation(
        sample.map((s) => ({ ...s, code: code + s.code })),
        target,
      ),
    ).toThrow();
  }
  expect(() =>
    planCrossFileConsolidation(
      sample.map((s) => ({ ...s, code: s.code.replace('{text}</i>', '{window.name}</i>') })),
      target,
    ),
  ).toThrow();
  expect(() =>
    planCrossFileConsolidation(
      sample.map((s, i) => (i !== 1 ? s : { ...s, code: s.code.replace('string', 'number') })),
      target,
    ),
  ).toThrow();
  expect(() =>
    planCrossFileConsolidation(
      [...sample, { file: 'ui/Badge.jsx', code: 'export const x=1' }],
      target,
    ),
  ).toThrow();
});
