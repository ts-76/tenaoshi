import { afterEach, expect, test } from 'vite-plus/test';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  renameSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MutationService,
  contentDigest,
  type MutationOperation,
} from '../../packages/server/src/mutation-service.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';

import {
  newRuleOptions,
  resolveNewRule,
  unresolvedDestination,
  type DestinationContext,
} from '../../packages/overlay/src/react-editor/style-destinations.js';

function destination(sources: DestinationContext['sources']): DestinationContext {
  return {
    sources,
    preferred: 'auto',
    width: 1024,
    rules: [],
    stylesheets: ['style.css'],
    inlineHas: () => false,
    cssHas: () => false,
  };
}

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

function fixture(ext: string, attributes: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'tenaoshi-classes-')));
  roots.push(root);
  const history = new HistoryStore();
  const service = new MutationService(root, {
    onPersist: (diffs) => history.push({ description: 'Fixture', diffs }),
  });
  const file = 'Heading.' + ext;
  if (ext === 'jsx')
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ dependencies: { 'solid-js': '*' } }),
    );
  const markup = '<h1 ' + attributes + '>Hello</h1>';
  const source =
    ext === 'vue'
      ? '<template>' + markup + '</template>'
      : ext === 'jsx'
        ? 'const Board = () => ' + markup
        : markup;
  const read = () => readFileSync(join(root, file), 'utf8');
  const write = (code: string) => writeFileSync(join(root, file), code);
  write(source);
  function op(change: MutationOperation['change']): MutationOperation {
    return {
      filePath: file,
      operationId: 'edit',
      line: 1,
      column: source.indexOf('<h1') + 1,
      expectedDigest: contentDigest(source),
      change,
    };
  }
  const append = (value: string) => op({ type: 'append-class', value });
  const replace = (value: string) =>
    op({ type: 'style', authoringRepresentation: 'tailwind', value: { className: value } });
  return { service, history, source, read, write, append, replace, file };
}

const cases = [
  ['vue', ':class="{active:on,h1:on}"'],
  ['svelte', 'class:active={on} class:h1={on}'],
  ['astro', 'class:list={{active:on,h1:on}}'],
  ['jsx', "classList={{active:on(),'board-h1':on()}}"],
];

test.each(cases)(
  '%s keeps disabled tokens out of both the literal and the new class suggestion',
  async (ext, binding) => {
    const f = fixture(ext, 'class="card" ' + binding);
    const info = f.service.inspectStyleSources(f.file, f.append('title'));
    expect(info.staticClasses).toEqual(['card']);
    expect(info.capabilities?.blocked.class).toBeUndefined();
    expect(newRuleOptions(destination(info))).toHaveLength(1);
    expect(info.suggestedClass.className).toBe(ext === 'jsx' ? 'board-h1-2' : 'h1-2');
    for (const [op, value] of [
      [f.append('title'), 'card title'],
      [f.replace('other'), 'other'],
    ] as const) {
      const draft = f.service.beginStaged();
      f.service.captureStaged(draft, [op]);
      const { reviewed } = f.service.reviewStaged(draft, [op]);
      expect(reviewed).toBeDefined();
      expect(f.read()).toBe(f.source);
      const edited = f.source.replace('active:', 'changed:').replace(':active=', ':changed=');
      expect(edited).not.toBe(f.source);
      f.write(edited);
      const history = f.history.getState();
      expect((await f.service.execute('stale-' + value, [op], reviewed)).success).toBe(false);
      expect(f.read()).toBe(edited);
      expect(f.history.getState()).toEqual(history);
      f.write(f.source);
      const result = await f.service.execute('approved-' + value, [op], reviewed);
      expect(result.success, result.error).toBe(true);
      expect(f.read()).toBe(f.source.replace('class="card"', 'class="' + value + '"'));
      expect((await f.service.restoreHistory('undo-' + value, f.history, 'undo')).success).toBe(
        true,
      );
      expect(f.read()).toBe(f.source);
    }
  },
);

test.each(cases)('%s refuses a proposed collision before preview or save', async (ext, binding) => {
  const f = fixture(ext, 'class="card" ' + binding);
  for (const edit of [f.append('active'), f.replace('active'), f.replace('two two')]) {
    expect((await f.service.preview([edit])).success).toBe(false);
    expect((await f.service.execute('blocked', [edit])).success).toBe(false);
    expect(f.read()).toBe(f.source);
    expect(f.history.getState().stack).toHaveLength(0);
  }
});

test.each([
  ...cases.map(([ext, binding]) => [ext, 'class="active" ' + binding]),
  ['vue', 'class="card" :class="classes"'],
  ['vue', 'class="card" :class="{...classes}"'],
  ['vue', 'class="card" :class="{active:on}" v-bind="attrs"'],
  ['vue', 'class="card" :class="{[name]:on}"'],
  ['svelte', 'class="card" class:active={on} {...attrs}'],
  ['astro', 'class="card" class:list={{...classes}}'],
  ['astro', 'class="card" class:list={{[name]:on}}'],
  ['astro', 'class="card" class:list={{active:on}} {...attrs}'],
  ['astro', 'class="card" class:list={{active:on,active:other}}'],
  ['jsx', 'class="card" classList={{...classes}}'],
  ['jsx', 'class="card" classList={{active:on()}} {...attrs}'],
  ['jsx', 'class="card" classList={{[name]:on()}}'],
  ['jsx', 'classList={{active:on()}} class="card"'],
])('%s protects ambiguous classes in %s', async (ext, attributes) => {
  const f = fixture(ext, attributes);
  const op = f.append('other');
  const info = f.service.inspectStyleSources(f.file, op);
  expect(info.capabilities?.blocked.class).toBeTruthy();
  const context = destination(info);
  expect(newRuleOptions(context)).toEqual([]);
  expect(resolveNewRule(context)).toBeUndefined();
  expect(unresolvedDestination(context)).toBe(info.capabilities?.blocked.class);
  expect((await f.service.preview([op])).success).toBe(false);
  expect((await f.service.execute('unsafe', [op])).success).toBe(false);
  expect(f.read()).toBe(f.source);
  expect(f.history.getState().stack).toHaveLength(0);
});

test('React can still append a class to a className expression', async () => {
  const f = fixture('tsx', 'className={on ? "active" : "other"}');
  const op = f.append('title');
  const info = f.service.inspectStyleSources(f.file, op);
  expect(info.capabilities?.blocked.class).toBeTruthy();
  expect(newRuleOptions(destination(info))).toHaveLength(1);
  expect((await f.service.preview([op])).success).toBe(true);
});

test('changing classList before review prevents rebasing an old Solid edit', () => {
  const f = fixture('jsx', 'class="card" classList={{active:on()}}');
  const op = f.append('title');
  const draft = f.service.beginStaged();
  f.service.captureStaged(draft, [op]);
  const edited = f.source.replace('active:', 'changed:');
  f.write(edited);
  const { reviewed, result } = f.service.reviewStaged(draft, [op]);
  expect(reviewed).toBeUndefined();
  expect(result.conflict?.reason).toBe('unmatched');
  expect(f.read()).toBe(edited);
  expect(f.history.getState().stack).toHaveLength(0);
});

test('Undo can reuse a class while the generated root registry still lists it', () => {
  const f = fixture('svelte', 'class:h1={on}');
  const root = roots.at(-1)!;
  const op = f.append('h1-2');
  const suggested = () => f.service.inspectStyleSources(f.file, op).suggestedClass.className;
  expect(suggested()).toBe('h1-2');
  const stale = JSON.stringify({ buckets: [{ elements: [{ classNames: ['h1-2'] }] }] });
  writeFileSync(join(root, 'tenaoshi-components.json'), stale);
  expect(suggested()).toBe('h1-2');
  writeFileSync(join(root, 'data.json'), stale);
  expect(suggested()).toBe('h1-3');
});

test('only the generated root registry is exempt from the class scan size limit', () => {
  const f = fixture('svelte', 'class:h1={on}');
  const root = roots.at(-1)!;
  const name = 'tenaoshi-components.json';
  const inspect = () => f.service.inspectStyleSources(f.file, f.append('h1-2'));
  writeFileSync(join(root, name), '{"buckets":[]}'.padEnd(16 * 1024 * 1024));
  const generated = inspect();
  expect(generated.suggestedClass.unverified).toBeUndefined();
  expect(newRuleOptions(destination(generated))).toHaveLength(1);

  mkdirSync(join(root, 'src'));
  renameSync(join(root, name), join(root, 'src', name));
  const authored = inspect();
  expect(authored.suggestedClass.unverified).toBe(true);
  expect(newRuleOptions(destination(authored))).toHaveLength(0);
});

test('new global classes avoid other routes and recheck the reviewed name on apply', async () => {
  const f = fixture('jsx', 'class="text-xl"');
  const root = roots.at(-1)!;
  const login = join(root, 'Login.jsx');
  const css = join(root, 'style.css');
  writeFileSync(css, '');
  writeFileSync(login, 'const Login=()=> <h1 class="text-xl board-h1"/>');
  const op = f.append('board-h1-2');
  const info = f.service.inspectStyleSources(f.file, op);
  const context = destination(info);
  const [fresh, shared] = newRuleOptions(context);
  expect(resolveNewRule({ ...context, preferred: fresh.value })).toMatchObject({
    className: 'board-h1-2',
    selector: '.board-h1-2',
  });
  expect(resolveNewRule({ ...context, preferred: shared.value })).toEqual({
    kind: 'new-rule',
    file: 'style.css',
    selector: '.text-xl',
  });
  expect(resolveNewRule(context)?.className).toBe('board-h1-2');
  const edits = [
    op,
    {
      ...op,
      filePath: css,
      operationId: 'rule',
      expectedDigest: contentDigest(''),
      line: 1,
      column: 1,
      change: {
        type: 'css-rule',
        value: {
          selector: '.board-h1-2',
          media: null,
          property: 'width',
          value: '123px',
          createBase: true,
        },
      },
    },
  ];
  const draft = f.service.beginStaged();
  f.service.captureStaged(draft, edits);
  const { reviewed } = f.service.reviewStaged(draft, edits);
  expect(reviewed).toBeDefined();
  writeFileSync(login, 'const Login=()=> <h1 class="text-xl board-h1-2"/>');
  expect((await f.service.execute('stale', edits, reviewed)).success).toBe(false);
  expect(f.read()).toBe(f.source);
  expect(readFileSync(css, 'utf8')).toBe('');
  expect(f.history.getState().stack).toHaveLength(0);
});
