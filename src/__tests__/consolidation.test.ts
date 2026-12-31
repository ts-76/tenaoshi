import { expect, test } from 'vite-plus/test';
import { planConsolidation } from '../../packages/token-discovery/src/consolidation.js';
const selection = { file: 'Pair.tsx', left: 'First', right: 'Second', name: 'Shared' };
const usage = 'export function App(){return <><First a="x"/><Second>ok</Second></>}';
const pair = 'function First(){return <i/>}\nfunction Second(){return <i/>}\n';
function plan(code: string) {
  return planConsolidation([{ file: selection.file, code }], selection);
}
test('merge identical declarations and replace both opening and closing tags', () => {
  expect(plan(pair + usage)).toMatchObject({
    replacements: 2,
    changes: [
      {
        before: pair + usage,
        content:
          'function Shared(){return <i/>}\n\n' +
          usage.replaceAll('First', 'Shared').replaceAll('Second', 'Shared'),
      },
    ],
  });
  expect(
    plan('const Second=()=> <i/>; const First=()=> <i/>; ' + usage).changes[0].content,
  ).toContain('const Shared=()=> <i/>;');
});
test('reject incompatible signatures, exports, scope collisions and indirect references', () => {
  for (const code of [
    'export ' + pair + usage,
    pair.replace('First()', 'First(a=1)') + usage,
    pair + usage + ';const Shared=1',
    pair + usage + ';const other=First',
    pair + usage + ';export {Second}',
    pair + usage.replace('App()', 'App(Shared)'),
    pair + usage.replace('App()', 'App(First)'),
    pair + usage.replace('<First a="x"/>', ''),
    pair + usage + ';eval("First")',
    pair + usage + ';const x=<Shared/>',
  ])
    expect(() => plan(code)).toThrow();
});

test('refuse a removal that turns two adjacent statements into one call', () => {
  expect(() =>
    plan(pair.replace('function Second', 'effect()\nfunction Second') + '(other)();\n' + usage),
  ).toThrow();
});
