import { expect, test } from 'vite-plus/test';
import { migrateComponentProps } from '../../packages/token-discovery/src/prop-codemod.js';

const source = (file: string, css: string) => ({ file, css });
const button = source(
  'ui/Button.tsx',
  'export function Button(props: Props){return <button {...props}/>;}',
);
const rule = {
  file: button.file,
  component: 'Button',
  props: { tone: 'intent' },
  variants: { tone: { danger: 'critical' } },
};
test('migrates alias and namespace usages, keeps syntax, and can run twice', () => {
  const page = source(
    'Page.tsx',
    `import {Button as B} from './ui/Button';
import * as UI from './ui/Button';
const one=<B tone="danger" title="danger" />;
const two=<UI.Button tone={/*keep*/ 'danger'} />;
const three=<B tone='info'/>;
function Local(B){return <B tone="danger"/>}
`.replaceAll('\n', '\r\n'),
  );
  const { files, count } = migrateComponentProps([button, page], rule);
  expect(count).toBe(5);
  expect(files).toEqual([
    {
      ...page,
      css: page.css
        .replace('tone="danger" title', 'intent="critical" title')
        .replace("tone={/*keep*/ 'danger'}", "intent={/*keep*/ 'critical'}")
        .replace("tone='info'", "intent='info'"),
      count: 5,
    },
  ]);
  expect(migrateComponentProps([button, ...files], rule)).toEqual({ files: [], count: 0 });
});
test.each([
  ['ui/Button.tsx', 'ui/Button.ts'],
  ['ui/Button.tsx', 'ui/Button.js'],
  ['ui/Button/index.tsx', 'ui/Button.ts'],
  ['ui/Button/index.tsx', 'ui/Button/index.js'],
  ['ui/Button/index.tsx', 'ui/Button/package.json'],
])('skips ambiguous imports of %s with %s but keeps explicit paths', (file, sibling) => {
  const definition = { ...button, file };
  const page = source(
    'Page.tsx',
    `import {Button} from './ui/Button'; import {Button as Exact} from './${file}';
const view=<><Button tone="danger"/><Exact tone="danger"/></>`,
  );
  const selection = { ...rule, file };
  expect(migrateComponentProps([definition, page], selection).count).toBe(4);
  const expected = {
    count: 2,
    files: [
      {
        ...page,
        count: 2,
        css: page.css.replace('<Exact tone="danger"', '<Exact intent="critical"'),
      },
    ],
  };
  expect(migrateComponentProps([definition, page, source(sibling, '')], selection)).toEqual(
    expected,
  );
  expect(migrateComponentProps([definition, page], selection, { moduleFiles: [sibling] })).toEqual(
    expected,
  );
});

test('only touches the matching export and local calls, including nested JSX', () => {
  const component = source(
    'A.jsx',
    'export default function Button(props){return <button {...props}/>};const x=<Button tone="danger"/>',
  );
  const page = source(
    'B.jsx',
    `import Btn from './A'; import {Button} from './ui/Button';
 const view=<Btn tone="danger" x={<Btn tone="danger"/>}><Button tone="danger"/></Btn>`,
  );
  const result = migrateComponentProps([button, component, page], {
    ...rule,
    file: 'A.jsx',
    component: 'default',
  });
  expect(result.count).toBe(6);
  expect(result.files.map((f) => f.file)).toEqual(['A.jsx', 'B.jsx']);
  expect(result.files[1].css).toContain('<Button tone="danger"/>');
});
test('skip conflict, dynamic variant, spread, shadowing and unrelated imports', () => {
  const page = source(
    'Page.jsx',
    `import {Button} from './ui/Button';
 import {Button as Other} from 'vendor';
 const v=<><Button {...props} tone="danger"/><Button tone="danger" intent="other"/><Button tone={value}/><Other tone="danger"/><Button tone="danger" tone="other"/></>;
 function Local(Button){return <Button tone="danger"/>}`,
  );
  expect(migrateComponentProps([button, page], rule).files).toEqual([]);
});
test('refuses unsafe, chained, ambiguous or incomplete changes', () => {
  for (const invalid of [
    null,
    {},
    { extra: 1 },
    { props: { a: 'b', b: 'c' } },
    { props: { a: 'c', b: 'c' } },
    { props: { a: 'children' } },
    { props: { a: 'x y' } },
    { variants: { intent: { old: 'new' } } },
    { variants: { tone: { danger: 'x" onClick={f}' } } },
    { variants: { tone: { a: 'b', b: 'a' } } },
  ]) {
    expect(() =>
      migrateComponentProps(
        [button],
        invalid === null
          ? invalid
          : Object.keys(invalid).length
            ? { ...rule, ...invalid }
            : invalid,
      ),
    ).toThrow();
  }
  expect(() => migrateComponentProps([button, button], rule)).toThrow(/Duplicate/);
  expect(() => migrateComponentProps([button, source('broken.tsx', 'const x=')], rule)).toThrow(
    /complete/,
  );
  expect(() => migrateComponentProps([button], { ...rule, component: 'Other' })).toThrow(
    /not found/,
  );
});
test('a variant-only rule and a prop-only rule can run independently', () => {
  const page = source(
    'A.jsx',
    `import {Button} from './ui/Button'; const x=<Button tone="danger" label={dynamic}/>;`,
  );
  const { file, component, variants } = rule;
  const changed = migrateComponentProps([button, page], { file, component, variants });
  expect(changed.files[0].css).toContain('tone="critical" label={dynamic}');
  const renamed = migrateComponentProps([button, page], {
    file,
    component,
    props: { label: 'text' },
  });
  expect(renamed.files[0].css).toContain('tone="danger" text={dynamic}');
});

test('prop edits follow only the selected public binding across memo, aliases and local calls', () => {
  const definition = source(
    button.file,
    `import {memo} from 'react';
export function Button(p: Props){return <button {...p}/>}
export const StaticButton=memo(Button);
export {Button as PrimaryButton};
const local=<><Button tone="danger"/><StaticButton tone="danger"/></>;`,
  );
  const page = source(
    'Page.tsx',
    `import {Button,StaticButton,PrimaryButton as Primary} from './ui/Button';
import * as UI from './ui/Button';
const page=<><Button tone="danger"/><StaticButton tone="danger"/><Primary tone="danger"/><UI.PrimaryButton tone="danger"/></>;`,
  );
  for (const [component, tags] of [
    ['StaticButton', ['StaticButton']],
    ['Button', ['Button']],
    ['PrimaryButton', ['Primary', 'UI.PrimaryButton']],
  ] as const) {
    const result = migrateComponentProps([definition, page], { ...rule, component });
    const updated = [definition, page].map(({ file, css }) => ({
      file,
      css: result.files.find((f) => f.file === file)?.css ?? css,
    }));
    expect(result.count).toBe(4);
    expect(updated).toEqual(
      [definition, page].map(({ file, css }) => ({
        file,
        css: tags.reduce<string>(
          (s, tag) => s.replace('<' + tag + ' tone="danger"', '<' + tag + ' intent="critical"'),
          css,
        ),
      })),
    );
    expect(migrateComponentProps(updated, { ...rule, component }).count).toBe(0);
  }
});

test('a default memo wrapper never targets local uses of its private implementation', () => {
  const definition = source(
    button.file,
    `import {memo} from 'react';
function Button(p: Props){return <button {...p}/>}
export default memo(Button);
const local=<Button tone="danger"/>;`,
  );
  const page = source(
    'Page.tsx',
    `import PublicButton from './ui/Button'; const page=<PublicButton tone="danger"/>;`,
  );
  expect(migrateComponentProps([definition, page], { ...rule, component: 'default' })).toEqual({
    count: 2,
    files: [{ ...page, count: 2, css: page.css.replace('tone="danger"', 'intent="critical"') }],
  });
});
