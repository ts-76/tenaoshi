import { test, expect } from 'vite-plus/test';
import { parse } from '@babel/parser';
import { componentCatalog } from '../../packages/token-discovery/src/components.js';
import { storybookFile } from '../../packages/token-discovery/src/storybook.js';

function doc(code: string, file = 'ui/Button.tsx') {
  return componentCatalog([{ file, code }]).components[0];
}
test('generates parseable CSF3 stories for independent variant axes and forwards sample text', () => {
  const button = doc(
    'export function Button({tone,size,...props}:Props){const tones={positive:"blue",negative:"red"} as const;const sizes={sm:8,lg:16};return <button style={{color:tones[tone], padding:sizes[size]}} {...props}/>}',
  );
  const file = storybookFile(button)!;
  expect(file.name).toBe('Button.stories.tsx');
  expect(file.content).toContain('import { Button as Component } from "./Button"');
  expect(file.content).toContain('"children": "Button"');
  expect(file.content).toContain('"tone": "negative"');
  expect(file.content).toContain('"size": "lg"');
  expect(file.content.match(/"control": "select"/g)).toHaveLength(2);
  const ast = parse(file.content, { sourceType: 'module', plugins: ['typescript', 'jsx'] });
  expect(ast.program.body.map((s) => s.type)).toEqual([
    'ImportDeclaration',
    'ExportDefaultDeclaration',
    'ExportNamedDeclaration',
    'ExportNamedDeclaration',
    'ExportNamedDeclaration',
  ]);
});
test('supports default, aliased and anonymous exports without using project expressions', () => {
  for (const code of [
    'export default function Button(){return <div/>}',
    'const Button=()=> <div/>;export default Button',
    'export default ()=> <div/>',
    'export default function(){return <div/>}',
  ]) {
    expect(storybookFile(doc(code))?.content).toContain('import Component from "./Button"');
  }
  const story = storybookFile(
    doc('const Local=({a=run()})=><a/>;export { Local as Link }', 'ui/links.jsx'),
  )!;
  expect(story.content).toContain('import { Link as Component } from "./links"');
  expect(story.content).not.toContain('run()');
});
test('excludes locals, type-only exports and unsafe module or binding names', () => {
  expect(storybookFile(doc('function Local(){return <div/>}'))).toBeUndefined();
  expect(storybookFile(doc('const Local=()=> <div/>; export type { Local }'))).toBeUndefined();
  const valid = doc('export const Link=()=> <a/>');
  for (const change of [
    { file: 'ui/Bad";alert(1).tsx' },
    { file: 'ui/Bad?url.tsx' },
    { file: 'ui/Link.stories.tsx' },
    { file: 'ui/Link.vue' },
    { exportName: 'Bad;run()' },
    { name: '../Bad' },
  ])
    expect(storybookFile({ ...valid, ...change })).toBeUndefined();
});
