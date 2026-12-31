import { test, expect } from 'vite-plus/test';
import { componentCatalog } from '../../packages/token-discovery/src/components.js';
import { planComponentMigration } from '../../packages/token-discovery/src/component-migration.js';

const button = 'export function Button(props){return <button className="cta" {...props}/>}';
const site = '<button className="cta" onClick={save} disabled>Save {msg}</button>';
const page = 'export const Page=()=> <>' + site + '</>';
function plan(code: string, extra = '') {
  const sources = [
    { file: 'ui/Button.tsx', code },
    ...(extra ? [{ file: 'Page.tsx', code: extra }] : []),
  ];
  const doc = componentCatalog(sources).components.find((c) => c.name === 'Button')!;
  const input = { file: doc.file, name: doc.name, sites: doc.adoption?.candidates ?? [] };
  return { sources, input, run: () => planComponentMigration(sources, input) };
}
test('migrate selected sites preserving handlers, children and surrounding text', () => {
  const { input, sources } = plan(button + '\n' + page.replace(site, site + site));
  expect(input.sites).toHaveLength(2);
  const result = planComponentMigration(sources, { ...input, sites: input.sites.slice(1) });
  expect(result.replacements).toBe(1);
  expect(result.changes[0].content).toBe(
    button +
      '\n' +
      page.replace(site, site + '<Button onClick={save} disabled>Save {msg}</Button>'),
  );
  expect(() =>
    planComponentMigration(sources, { ...input, sites: [input.sites[0], input.sites[0]] }),
  ).toThrow();
  expect(() => planComponentMigration(sources, input, { limited: true, skipped: 0 })).toThrow();
  expect(() =>
    planComponentMigration([{ ...sources[0], code: '\n' + sources[0].code }], input),
  ).toThrow();
});
test('preserve directives and import once, or reuse an existing named alias', () => {
  const output = plan(button, '"use client";\r\n' + page.replace(site, site + site)).run();
  expect(output.changes[0].content).toBe(
    '"use client";\r\nimport { Button } from "./ui/Button";\r\n' +
      page.replace(site, '<Button onClick={save} disabled>Save {msg}</Button>'.repeat(2)),
  );
  const prefix = 'import {Button as B} from "./ui/Button";';
  expect(plan(button, prefix + page).run().changes[0].content).toBe(
    prefix + page.replace(site, '<B onClick={save} disabled>Save {msg}</B>'),
  );
});
test('match generated variant maps for both axes', () => {
  const code =
    'export function Button({tone,size,...props}){const tones={primary:"blue",danger:"red"} as const;const sizes={lg:16,sm:8};return <button style={{color:tones[tone],padding:sizes[size],gap:4}} {...props}/>;}';
  const legacy = page.replace(site, '<button style={{color:"blue",padding:16,gap:4}}>Go</button>');
  expect(plan(code, legacy).run().changes[0].content).toContain(
    '<Button tone="primary" size="lg">Go</Button>',
  );
  for (const unsafe of [
    legacy.replace('style=', 'size="xl" style='),
    legacy.replace('color:"blue",padding:16', 'padding:16,color:"blue"'),
  ])
    expect(plan(code, unsafe).run).toThrow();
  expect(plan(code.replace('danger:"red"', 'danger:"blue"'), legacy).run).toThrow();
});
test('reject behavior, shadowing, ref forwarding, lost children and unsafe imports', () => {
  for (const code of [
    button.replace('return', 'alert();return'),
    button.replace('/>', '>fixed</button>'),
    button.replace('className', 'type="button" className'),
    button.replace('props)', 'props={})'),
    button + ';initialize()',
  ])
    expect(plan(code, page).run).toThrow();
  expect(plan(button, page.replace('onClick', 'ref')).run).toThrow();
  expect(plan(button + '\n' + page.replace('()=>', '(Button)=>')).run).toThrow();
  expect(
    plan(button, 'import {Button as B} from "./ui/Button";' + page.replace('()=>', '(B)=>')).run,
  ).toThrow();
});
