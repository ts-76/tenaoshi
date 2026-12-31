import { afterEach, expect, test } from 'vite-plus/test';
import { mkdtempSync, realpathSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MutationService,
  contentDigest,
  type MutationOperation,
} from '../../packages/server/src/mutation-service.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { externalWidthAllowed } from '../../packages/overlay/src/react-editor/dynamic-color.js';
import type { DestinationContext } from '../../packages/overlay/src/react-editor/style-destinations.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
const color = "on ? 'red' : '#00f'";
const fixtures = [
  ['Card.vue', `<template><h1 class="card" :style="{color: ${color}}">Hi</h1></template>`],
  ['Card.svelte', `<h1 class="card" style:color={${color}}>Hi</h1>`],
  ['Card.astro', `<h1 class="card" style={{color:${color}}}>Hi</h1>`],
  [
    'Card.jsx',
    `export function Card(){ return <h1 class="card" style={{color:${color}}}>Hi</h1> }`,
  ],
];
const css = '.card { width: 120px; }';
function project(file: string, code: string, sheet = css) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'tenaoshi-dynamic-color-')));
  roots.push(root);
  const history = new HistoryStore();
  const service = new MutationService(root, {
    onPersist: (diffs) => history.push({ description: 'Width', diffs }),
  });
  const read = (path: string) => readFileSync(join(root, path), 'utf8');
  const write = (path: string, value: string) => writeFileSync(join(root, path), value);
  if (file.endsWith('jsx'))
    write('package.json', JSON.stringify({ dependencies: { 'solid-js': '1.9.21' } }));
  write(file, code);
  write('style.css', sheet);
  const ref = {
    file,
    line: 1,
    column: code.indexOf('<h1') + 1,
    expectedDigest: contentDigest(code),
  };
  const op: MutationOperation = {
    filePath: 'style.css',
    operationId: 'width',
    line: 1,
    column: 1,
    expectedDigest: contentDigest(sheet),
    change: {
      type: 'css-rule',
      value: {
        dynamicColor: ref,
        selector: '.card',
        media: null,
        property: 'width',
        value: '235px',
      },
    },
  };
  return { service, history, op, ref, read, write };
}

test.each(fixtures)(
  '%s reviews an existing external width without touching the binding',
  async (file, code) => {
    const { service, history, op, ref, read, write } = project(file, code);
    const sources = service.inspectStyleSources(file, ref);
    expect(sources.capabilities?.dynamicColor).toBe(true);
    expect(sources.capabilities?.blocked.style).toBeTruthy();
    const rule = { file: 'style.css', selector: '.card', media: null };
    const destination = { rule, source: service.inspectCssRule('style.css', rule) };
    const context: DestinationContext = {
      preferred: 'auto',
      width: 1200,
      sources,
      rules: [destination],
      inlineHas: () => false,
      cssHas: () => true,
    };
    expect(externalWidthAllowed(context, 'width')).toBe(true);
    expect(externalWidthAllowed(context, 'color')).toBe(false);
    expect(externalWidthAllowed({ ...context, cascadeIncomplete: true }, 'width')).toBe(false);
    expect(
      externalWidthAllowed({ ...context, rules: [destination, { ...destination }] }, 'width'),
    ).toBe(false);
    const staged = service.beginStaged();
    service.captureStaged(staged, [op]);
    const { reviewed } = service.reviewStaged(staged, [op]);
    expect(reviewed).toBeDefined();
    write(file, code.replace('color', 'width'));
    expect((await service.execute('stale', [op], reviewed)).success).toBe(false);
    expect(read('style.css')).toBe(css);
    expect(history.getState().stack).toHaveLength(0);
    write(file, code);
    const applied = await service.execute('width', [op], reviewed);
    expect(applied.success, applied.error).toBe(true);
    expect(read(file)).toBe(code);
    expect(read('style.css')).toBe('.card { width: 235px; }');
    expect((await service.restoreHistory('undo', history, 'undo')).success).toBe(true);
    expect(read('style.css')).toBe(css);
    expect(read(file)).toBe(code);
  },
);
test.each(
  fixtures.flatMap(([file, code]) => [
    [file, code.replace('color', 'width')],
    [file, code.replace('color', 'all')],
    [file, code.replace(color, "on ? 'red;width:10px' : 'blue'")],
    [
      file,
      code.replace(
        'class="card"',
        file.endsWith('vue') ? 'v-bind="attrs" class="card"' : '{...attrs} class="card"',
      ),
    ],
    ...(file.endsWith('svelte')
      ? [[file, code.replace('>Hi', ' style:width={size}>Hi')]]
      : [
          [file, code.replace('color:', '[key]:')],
          [file, code.replace('color:', '...styles,color:')],
          [file, code.replace('color:', 'width:size,color:')],
        ]),
  ]),
)('rejects unproven binding %s %s', async (file, code) => {
  const { service, history, op, ref, read } = project(file, code);
  expect(service.inspectStyleSources(file, ref).capabilities?.dynamicColor).toBeFalsy();
  expect((await service.preview([op])).success).toBe(false);
  expect((await service.execute('conflict', [op])).success).toBe(false);
  expect(read(file)).toBe(code);
  expect(read('style.css')).toBe(css);
  expect(history.getState().stack).toHaveLength(0);
});

test.each([
  '.card {color: red}',
  '.card { width: 1px; all: unset; }',
  css + css,
  '.card { width: 1px; inline-size: 2px; }',
])('rejects an ambiguous or missing width in %s', async (sheet) => {
  const { service, history, op, read } = project(...(fixtures[0] as [string, string]), sheet);
  expect((await service.execute('ambiguous', [op])).success).toBe(false);
  expect(read('style.css')).toBe(sheet);
  expect(history.getState().stack).toHaveLength(0);
});

test.each([
  { property: 'color' },
  { selector: '.other' },
  { media: '(max-width: 900px)' },
  { createBase: true },
  { value: null },
])('rejects an inconsistent dynamic width request %o', async (overrides) => {
  const [file, code] = fixtures[0];
  const sheet = '.card { width: 120px; color: red; } .other { width: 80px; }';
  const { service, history, op, read } = project(file, code, sheet);
  Object.assign(op.change.value, overrides);
  expect((await service.preview([op])).success).toBe(false);
  expect((await service.execute('changed', [op])).success).toBe(false);
  expect(read(file)).toBe(code);
  expect(read('style.css')).toBe(sheet);
  expect(history.getState().stack).toHaveLength(0);
});

test('a changed stylesheet invalidates approval even if the class and width still exist', async () => {
  const [file, code] = fixtures[0];
  const { service, history, op, read, write } = project(file, code);
  const staged = service.beginStaged();
  service.captureStaged(staged, [op]);
  const { reviewed } = service.reviewStaged(staged, [op]);
  expect(reviewed).toBeDefined();
  const changed = css.replace('120px', '125px');
  write('style.css', changed);
  expect((await service.execute('stale', [op], reviewed)).success).toBe(false);
  expect(read('style.css')).toBe(changed);
  expect(read(file)).toBe(code);
  expect(history.getState().stack).toHaveLength(0);
});

test.each(fixtures)(
  '%s checks inactive class dimensions including changes during review',
  async (file, code) => {
    const binding = file.endsWith('vue')
      ? ':class="{lit:on}"'
      : file.endsWith('svelte')
        ? 'class:lit={on}'
        : file.endsWith('astro')
          ? 'class:list={{lit:on}}'
          : 'classList={{lit:on}}';
    const source = code.replace('class="card"', 'id="title" class="label card" ' + binding);
    const sheet = '.card { width: 120px; height: 60px; } .lit { width: 90px; }';
    const { service, op, ref, read, write, history } = project(file, source, sheet);
    const caps = service.inspectStyleSources(file, ref).capabilities;
    expect(caps?.dynamicColor).toBe(true);
    expect(caps?.conflictingDimensions).toEqual(['width']);
    expect((await service.preview([op])).success).toBe(false);
    op.change.value.property = 'height';
    const draft = service.beginStaged();
    service.captureStaged(draft, [op]);
    const { reviewed } = service.reviewStaged(draft, [op]);
    expect(reviewed).toBeDefined();
    write('other.css', '.lit { block-size: 4px; }');
    expect((await service.execute('changed', [op], reviewed)).success).toBe(false);
    expect(history.getState().stack).toHaveLength(0);
    expect(read('style.css')).toBe(sheet);
    write('other.css', '.lit { color: red; }');
    expect((await service.execute('save', [op], reviewed)).success).toBe(true);
    expect(read('style.css')).toBe(sheet.replace('60px', '235px'));
    expect(read(file)).toBe(source);
    expect((await service.restoreHistory('undo', history, 'undo')).success).toBe(true);
    expect(read('style.css')).toBe(sheet);
  },
);

test.each([
  ['.little', false],
  ['.lit-more', false],
  ['.footer[class]', false],
  ['.lit[class]', true],
  ['[class][class~="lit"]', true],
  ['[class~="little"]', false],
  ['[class~="lit"]', true],
  ['[class ~= "LIT" i]', true],
  ['[class="card lit"]', true],
  ['.other:is(.lit, .elsewhere)', true],
  ['[class*="li"]', true],
] as const)('inactive class token lit and %s', async (selector, conflict) => {
  const [file, code] = fixtures[0];
  const source = code.replace('class="card"', 'class="card" :class="{lit:on}"');
  const { service, op, ref, write, read, history } = project(file, source);
  const staged = service.beginStaged();
  service.captureStaged(staged, [op]);
  const { reviewed } = service.reviewStaged(staged, [op]);
  expect(reviewed).toBeDefined();
  write('other.css', selector + ' { width: 90px !important }');
  expect(service.inspectStyleSources(file, ref).capabilities?.conflictingDimensions).toEqual(
    conflict ? ['width'] : [],
  );
  expect((await service.preview([op])).success).toBe(!conflict);
  expect((await service.execute('apply', [op], reviewed)).success).toBe(!conflict);
  expect(read('style.css')).toBe(conflict ? css : css.replace('120px', '235px'));
  expect(history.getState().stack).toHaveLength(conflict ? 0 : 1);
});
