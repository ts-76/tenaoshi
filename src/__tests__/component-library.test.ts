import { HistoryStore } from '../../packages/server/src/history-manager.js';
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vite-plus/test';
import { AnnotationStore } from '../../packages/server/src/annotation-store.js';
import { componentLibrary, insertComponent } from '../../packages/server/src/component-library.js';
import { contentDigest, MutationService } from '../../packages/server/src/mutation-service.js';
import { ProjectPaths } from '../../packages/server/src/project-paths.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const app = 'export function App(){return <section>Existing</section>}';
const card = 'export const Card=()=> <article>Card</article>';
function setup(code = app, definition = card) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'tenaoshi-library-')));
  roots.push(root);
  const write = (name: string, s: string) => writeFileSync(join(root, name), s);
  const paths = new ProjectPaths(root);
  write('App.tsx', code);
  write('Card.tsx', definition);
  const target = {
    file: 'App.tsx',
    expectedDigest: contentDigest(code),
    line: 1,
    column: code.indexOf('<section') + 1,
  };
  const component = { file: 'Card.tsx', name: 'Card', digest: contentDigest(definition) };
  const insert = () => insertComponent(paths, target.file, code, target, component).content;
  return { root, paths, write, target, component, insert };
}

test('lists top-level local or exported JSX definitions, excluding generated files and links', () => {
  const { paths, root, write } = setup(
    app + '; const Local=()=> <span />',
    card + ';function Private(){return <div/>}',
  );
  write('.hidden.tsx', card);
  write('bad.tsx', 'const X = <bad');
  symlinkSync(join(root, 'Card.tsx'), join(root, 'Linked.tsx'));
  const { components, skipped } = componentLibrary(paths, 'App.tsx');
  expect(components.map((x) => x.name).sort()).toEqual(['App', 'Card', 'Local']);
  expect(skipped).toBe(1);
});

test('reuses named and default imports, preserving aliases', () => {
  for (const [pre, def] of [
    ["import {Card as Tile} from './Card';", card],
    ["import Tile from './Card.tsx';", 'export default function Card(){return <span/>}'],
  ]) {
    expect(setup(pre + app, def).insert()).toBe(
      pre + app.replace('</section>', '<Tile /></section>'),
    );
  }
});

test('keeps directives and allows optional props and self-closing containers', () => {
  const code = "'use client';" + app.replace('<section>Existing</section>', '<section/>');
  const { insert } = setup(
    code,
    'export default function Card({title}:{title?:string}){return <div>{title}</div>}',
  );
  expect(insert()).toBe(
    code
      .replace('export function', 'import Card from "./Card";\nexport function')
      .replace('<section/>', '<section><Card /></section>'),
  );
});

test('rejects required props, shadowing and invalid parents', () => {
  expect(
    setup(app, 'export function Card({title}:{title:string}){return <div>{title}</div>}').insert,
  ).toThrow(/props/);
  expect(setup('const Card=1;' + app).insert).toThrow(/already used/);
  expect(
    setup("import {Card as Tile} from './Card';" + app.replace('App()', 'App(Tile)')).insert,
  ).toThrow(/shadowed/);
  expect(setup(app.replace('<section>', '<section {...props}>')).insert).toThrow(/container/);
  expect(
    setup(app.replace('<section>', '<section dangerouslySetInnerHTML={html}>')).insert,
  ).toThrow(/container/);
});

test('rejects local recursion and transitive module cycles', () => {
  const code = app + ';const Child=()=> <App/>';
  const { paths, target, insert, write } = setup(code, "import './other';" + card);
  write('other.ts', "export { App } from './App'");
  expect(insert).toThrow(/circular/);
  for (const name of ['App', 'Child'])
    expect(() =>
      insertComponent(paths, 'App.tsx', code, target, {
        file: 'App.tsx',
        name,
        digest: target.expectedDigest,
      }),
    ).toThrow(/recursively/);
});

test('rejects changes to either file after preview and leaves external edits untouched', async () => {
  for (const file of ['App.tsx', 'Card.tsx']) {
    const { root, target, component, write } = setup();
    const store = new AnnotationStore(root, new MutationService(root));
    await store.component({ ...target, component, apply: false });
    const changed = (file === 'App.tsx' ? app : card) + ' // external';
    write(file, changed);
    await expect(store.component({ ...target, component, apply: true })).rejects.toThrow(/changed/);
    expect(readFileSync(join(root, file), 'utf8')).toBe(changed);
    if (file !== 'App.tsx') expect(readFileSync(join(root, 'App.tsx'), 'utf8')).toBe(app);
  }
});

test('uses namespace members and extends existing value imports', () => {
  const ns = "import * as UI from './Card';";
  expect(setup(ns + app).insert()).toBe(ns + app.replace('</section>', '<UI.Card /></section>'));
  const code = "import { Other } from './Card';" + app;
  expect(setup(code, card + ';export const Other=1').insert()).toBe(
    code.replace('{ Other }', '{ Card, Other }').replace('</section>', '<Card /></section>'),
  );
});

async function rejectBoth(code: string, definition: string, reason: RegExp, local = false) {
  const { root, target, component, write } = setup(code, definition);
  write('helper.ts', "import 'server-only';export const secret=1");
  const store = new AnnotationStore(root, new MutationService(root));
  const choice = local
    ? { ...component, file: target.file, digest: target.expectedDigest }
    : component;
  for (const apply of [false, true]) {
    await expect(store.component({ ...target, component: choice, apply })).rejects.toThrow(reason);
    expect(readFileSync(join(root, target.file), 'utf8')).toBe(code);
  }
}

test('rejects recursion through conditional owners and local aliases outside the catalog', async () => {
  const owner = 'function App(){return ready ? <section>Existing</section> : null}';
  await rejectBoth(owner + ';const Card=()=> <App/>', card, /recursively/, true);
  await rejectBoth(owner + ';const Alias=App; const Card=()=> <Alias/>', card, /recursively/, true);
});

test('permits Vite assets without treating unresolved code as an asset', async () => {
  const definition =
    "import photo from './photo.webp';import icon from './icon.svg?url';export const Card=()=> <img src={photo}/>";
  const { root, target, component, write } = setup(app, definition);
  write('photo.webp', 'asset');
  write('icon.svg', '<svg/>');
  const store = new AnnotationStore(root, new MutationService(root));
  await store.component({ ...target, component, apply: false });
  await store.component({ ...target, component, apply: true });
  expect(readFileSync(join(root, target.file), 'utf8')).toContain('<Card />');
  expect(setup(app, "import './missing.ts';" + card).insert).toThrow(/resolve/);
});

test('rejects server-only imports across direct and transitive client boundaries', async () => {
  const client = "'use client';" + app;
  await rejectBoth(client, "import 'server-only';" + card, /server-only/);
  await rejectBoth(client, "import './helper';" + card, /server-only/);
  await rejectBoth(app, "'use client';import './helper';" + card, /server-only/);
  expect(setup(app, "import 'server-only';" + card).insert()).toContain('<Card />');
});

test.each(['App', 'barrel'])(
  'checks parent client imports via %s again at apply',
  async (entry) => {
    const { root, target, component, write } = setup(app, "import 'server-only';" + card);
    const store = new AnnotationStore(root, new MutationService(root));
    write('barrel.ts', "export { App } from './App'");
    write('Parent.tsx', "import {App} from './" + entry + "';");
    const input = { ...target, component };
    expect(await store.component({ ...input, apply: false })).toHaveProperty('files');
    write('Parent.tsx', "'use client';import {App} from './" + entry + "';");
    for (const apply of [false, true]) {
      await expect(store.component({ ...input, apply })).rejects.toThrow(/server-only/);
      expect(readFileSync(join(root, target.file), 'utf8')).toBe(app);
    }
  },
);

test('permits server action dependencies through preview, save and undo', async () => {
  const { root, target, component, write } = setup(
    app,
    "'use client';import {save} from './actions';export const Card=()=> <form action={save}/>",
  );
  write(
    'actions.ts',
    "'use server';import {secret} from './data';export async function save(){return secret}",
  );
  write('data.ts', "import 'server-only';export const secret=1");
  const history = new HistoryStore();
  const mutations = new MutationService(root, {
    onPersist: (diffs, _, ids) => history.push({ description: 'Insert Card', diffs }, ids),
  });
  const store = new AnnotationStore(root, mutations);
  expect(await store.component({ ...target, component, apply: false })).toHaveProperty('files');
  expect(await store.component({ ...target, component, apply: true })).toEqual({ applied: true });
  expect(readFileSync(join(root, target.file), 'utf8')).toContain('<Card />');
  expect((await mutations.restoreHistory('undo', history, 'undo')).success).toBe(true);
  expect(readFileSync(join(root, target.file), 'utf8')).toBe(app);
});
test('keeps client checks on parallel paths and cycle checks across actions', () => {
  const { write, insert } = setup(
    "'use client';" + app,
    "import './data';import './actions';" + card,
  );
  write('actions.ts', "'use server';import './data';export async function save(){}");
  write('data.ts', "import 'server-only';");
  expect(insert).toThrow(/server-only/);
  write('actions.ts', "'use server';import './App';export async function save(){}");
  expect(insert).toThrow(/circular/);
});

test.each(['tsconfig.json', 'jsconfig.json'])(
  'checks parent paths and re-exports from %s',
  async (config) => {
    const { root, write, component, target } = setup(app, "import 'server-only';" + card);
    write(
      config,
      '{ // Next.js aliases\n "compilerOptions":{"baseUrl":".","paths":{"@/*":["./*"],},},}',
    );
    write('barrel.ts', "export {App} from '@/App'");
    const store = new AnnotationStore(root, new MutationService(root));
    for (const name of ['App', 'barrel']) {
      write('Client.tsx', "'use client';import {App} from '@/" + name + "';");
      for (const apply of [false, true]) {
        await expect(store.component({ ...target, component, apply })).rejects.toThrow(
          /server-only/,
        );
        expect(readFileSync(join(root, target.file), 'utf8')).toBe(app);
      }
    }
  },
);

test.each([
  { '@/App': ['./app-types.d.ts', './Alternate', './App'] },
  { '@/App': ['./Alternate', './App'] },
  { '@/*': ['./*'], '@/App': ['./Alternate'] },
  { '@*': ['.*'], '@/*': ['./Alternate'] },
  { '@/*': ['./missing/*', './Alternate', './*'] },
])('uses only the first resolved parent dependency for %j', async (paths) => {
  const { root, write, component, target } = setup(app, "import 'server-only';" + card);
  write('tsconfig.json', JSON.stringify({ compilerOptions: { paths } }));
  write('Client.tsx', "'use client';import {App} from '@/App';");
  write('app-types.d.ts', 'export declare function App(): unknown;');
  write('Alternate.tsx', app);
  const store = new AnnotationStore(root, new MutationService(root));
  for (const apply of [false, true]) {
    await expect(
      store.component({ ...target, file: 'Alternate.tsx', component, apply }),
    ).rejects.toThrow(/server-only/);
    expect(readFileSync(join(root, 'Alternate.tsx'), 'utf8')).toBe(app);
    await store.component({ ...target, component, apply });
    expect(readFileSync(join(root, 'App.tsx'), 'utf8').includes('<Card />')).toBe(apply);
  }
});

test('leaves unknown props unavailable on wrappers that read props before spreading', () => {
  const { insert } = setup(
    app,
    'export function Card(props){return <div className={props.user.name} {...props} />}',
  );
  expect(insert).toThrow(/unknown props/);
});
