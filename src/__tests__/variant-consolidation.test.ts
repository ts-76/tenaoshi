import { expect, test } from 'vite-plus/test';
import { componentCatalog } from '../../packages/token-discovery/src/components.js';
import { planVariantConsolidation } from '../../packages/token-discovery/src/variant-consolidation.js';
const left = 'BluePill',
  right = 'RedPill',
  name = 'SharedPill';
const pair =
  'function BluePill(){return <span className="pill" style={{color:"blue"}}>Info</span>} function RedPill(){return <span className="pill" style={{color:"red"}}>Info</span>} export function Pills(){return <><BluePill/><RedPill/></>}';
function plan(code: string, file = 'Pair.tsx') {
  return planVariantConsolidation([{ file, code }], { file, left, right, name });
}
test('rewrite both pill calls into a typed, discoverable variant', () => {
  const result = plan(pair);
  expect(result.replacements).toBe(2);
  const { content, before, file } = result.changes[0];
  expect(before).toBe(pair);
  expect(content).toContain('variant: "BluePill" | "RedPill"');
  expect(content).toContain('<SharedPill variant="BluePill"/><SharedPill variant="RedPill"/>');
  const doc = componentCatalog([{ file, code: content }]).components.find((x) => x.name === name)!;
  expect(doc.fields).toContainEqual({
    property: 'color',
    prop: 'variant',
    values: [
      { label: left, value: 'blue' },
      { label: right, value: 'red' },
    ],
  });
  expect(doc.api?.diagnostics).toEqual([]);
});
test('keep props, children and matching styles while className and padding vary', () => {
  const pill = (id: string, size: number) =>
    'const ' +
    id +
    '= (props)=> <span className="' +
    id +
    '" style={{padding:' +
    size +
    ',gap:4,color:"red"}} {...props}/>;';
  const code =
    pill(right, 4) +
    pill(left, 8) +
    'export function Page(){return <><BluePill id="a">Text</BluePill><RedPill/></>}';
  const { content } = plan(code, 'Pair.jsx').changes[0];
  expect(content).toContain('className={variantValue0[variant]}');
  expect(content).toContain('padding:variantValue1[variant]');
  expect(content).toContain('<SharedPill variant="BluePill" id="a">Text</SharedPill>');
  expect(content).not.toContain('as const');
  const typed = plan(code.replaceAll('(props)', '(props: { id?: string; children?: string })'))
    .changes[0].content;
  expect(typed).toContain('& { id?: string; children?: string }');
});
test('reject external references, dynamic styles, shadowed names, conflicting props or different content', () => {
  for (const code of [
    'export ' + pair,
    pair + ';const alias=BluePill',
    pair.replace('>Info', '>Other'),
    pair.replace('"blue"', 'dynamic'),
    pair.replace('Pills()', 'Pills(SharedPill)'),
    pair.replace('<BluePill/>', '<BluePill variant="a"/>'),
    pair.replace('<BluePill/>', '<BluePill {...attrs}/>'),
    pair.replaceAll('>Info', '>{variantValue1}'),
    pair.replace('RedPill()', 'RedPill(props)'),
    pair.replace('"red"', '"blue"'),
  ])
    expect(() => plan(code)).toThrow();
});
