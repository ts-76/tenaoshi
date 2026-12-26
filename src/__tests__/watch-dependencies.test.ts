import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, expect, test } from 'vite-plus/test';
import { DependencyIndex } from '../../packages/server/src/dependency-index.js';
import { contentDigest } from '../../packages/server/src/mutation-service.js';
import { ProjectPaths } from '../../packages/server/src/project-paths.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-dependencies-'));
  dirs.push(dir);
  function write(file: string, source: string) {
    const absolute = path.join(dir, file);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, source);
    return contentDigest(source);
  }
  write(
    'tsconfig.json',
    '{ "compilerOptions": { "paths": { "@/*": ["./src/*"], /* alias */ }, }, }',
  );
  const button = write(
    'src/Button.tsx',
    [
      "import styles from './Button.module.css';",
      "import './loop';",
      'export const Button = () => <button className={styles.button}/>;',
      'export const load = (name: string) => import(name);',
      "import './missing';",
    ].join('\n'),
  );
  write('src/loop.ts', "import './Button';");
  write(
    'src/index.ts',
    "import { Button as LocalButton } from './Button'; export { LocalButton as Button };",
  );
  write(
    'src/pages/one.tsx',
    "import { Button as Action } from '@/index'; export default () => <Action/>;",
  );
  write(
    'src/pages/two.tsx',
    "import { Button } from '@/Button'; export default () => <><Button/><Button/></>;",
  );
  write('src/Button.module.css', '.button { padding: var(--space-md); }');
  write('theme.css', ':root { --space-md: 8px; }\n:root { --space-md: 16px; }');
  const index = new DependencyIndex(new ProjectPaths(dir));
  return { dir, index, write, button };
}

const loc = (file: string, line = 1, column = 1) => ({ file, line, column });

test('reads lazy branches in both directions with typed static sites, tokens, routes and unknowns', () => {
  const { index, button } = fixture();
  const start = index.start(loc('src/Button.tsx', 3), button, 'dependencies');
  const neighbors = start.neighbors;
  expect(neighbors.map(({ edge }) => edge.kind)).toEqual([
    'stylesheet',
    'import',
    'declaration',
    'dynamic',
    'import',
  ]);
  expect(
    neighbors.filter(({ edge }) => edge.status === 'unverified').map(({ node }) => node.label),
  ).toEqual(['name', './missing']);
  expect(neighbors.every(({ node }) => !('neighbors' in node))).toBe(true);

  const declaration = neighbors.find(({ edge }) => edge.kind === 'declaration')!.node;
  const tokens = index.branch(declaration.id, start.revision, 'dependencies', 'token');
  expect(tokens.total).toBe(2);
  expect(tokens.neighbors.map(({ node }) => node.location)).toEqual([
    loc('theme.css', 1, 9),
    loc('theme.css', 2, 9),
  ]);
  const token = tokens.neighbors[0].node;
  expect(
    index.branch(token.id, start.revision, 'dependencies', 'override').neighbors[0].node.id,
  ).toBe(tokens.neighbors[1].node.id);
  expect(index.branch(token.id, start.revision, 'dependents', 'token').neighbors[0].node.id).toBe(
    declaration.id,
  );
  expect(index.branch(declaration.id, start.revision, 'dependents').neighbors).toContainEqual(
    expect.objectContaining({
      node: start.node,
      edge: expect.objectContaining({ label: '.button' }),
    }),
  );

  const users = index.branch(start.node.id, start.revision, 'dependents');
  expect(users.jsxReferences).toBe(2);
  const barrel = users.neighbors.find(({ edge }) => edge.kind === 're-export')!.node;
  const one = index.branch(barrel.id, start.revision, 'dependents', 'jsx');
  expect(one.total).toBe(1);
  expect(one.neighbors[0].edge.label).toBe('Action');
  expect(
    index.branch(one.neighbors[0].node.id, start.revision, 'dependents', 'route').neighbors[0].node
      .route,
  ).toBe('/one');
  const two = users.neighbors.find(({ edge }) => edge.kind === 'jsx')!.node;
  expect(index.branch(two.id, start.revision, 'dependents', 'route').neighbors[0].node.route).toBe(
    '/two',
  );
  const cycle = neighbors.find(({ node }) => node.label === 'src/loop.ts')!.node;
  expect(index.branch(cycle.id, start.revision, 'dependencies').neighbors[0].node.id).toBe(
    start.node.id,
  );
});

test('replaces edited branches and resolves added, removed and redirected targets', () => {
  const { dir, index, write, button } = fixture();
  const start = () => index.start(loc('src/Button.tsx', 3), button, 'dependencies');
  const before = start();
  expect(start().revision).toBe(before.revision);
  write('src/missing.ts', 'export const added = true;');
  const added = start();
  expect(added.revision).toBeGreaterThan(before.revision);
  expect(added.neighbors.at(-1)?.node.label).toBe('src/missing.ts');
  expect(() => index.branch(before.node.id, before.revision, 'dependencies')).toThrow(
    'Dependencies changed',
  );
  fs.rmSync(path.join(dir, 'src/missing.ts'));
  expect(start().neighbors.at(-1)?.edge.status).toBe('unverified');

  const changed = write('src/Button.module.css', '\n.button { padding: var(--space-lg); }');
  const css = index.start(loc('src/Button.module.css', 2, 11), changed, 'dependencies');
  expect(css.node.kind).toBe('declaration');
  expect(css.neighbors[0].node.label).toBe('--space-lg');
  expect(css.neighbors[0].edge.status).toBe('unverified');
  expect(() => index.start(loc('src/Button.module.css'), button, 'dependencies')).toThrow(
    'source changed',
  );

  write('tsconfig.json', '{"compilerOptions":{"paths":{"@/*":["./other/*"]}}}');
  const aliased = index.branch(start().node.id, start().revision, 'dependents');
  expect(aliased.neighbors.some(({ node }) => node.label === 'src/pages/two.tsx')).toBe(false);
});

test('paginates neighbors without changing the total or selecting ambiguous files', () => {
  const { index, write, button } = fixture();
  write('src/loop.jsx', 'export default function Other() { return <div/>; }');
  write(
    'src/pages/many.tsx',
    "import { Button } from '@/Button'; export const items = <>" + '<Button/>'.repeat(35) + '</>;',
  );
  const result = index.start(loc('src/Button.tsx', 3), button, 'dependents', 'jsx');
  expect(result.total).toBe(37);
  expect(result.neighbors).toHaveLength(32);
  const next = index.branch(result.node.id, result.revision, 'dependents', 'jsx', 32);
  expect(next.neighbors).toHaveLength(5);
  const outgoing = index.branch(result.node.id, result.revision, 'dependencies');
  expect(outgoing.neighbors.find(({ node }) => node.label === './loop')?.edge.status).toBe(
    'unverified',
  );
});

test('keeps extensionless component edges when a same-name stylesheet is added', () => {
  const { index, write, button } = fixture();
  const page = write(
    'src/pages/three.tsx',
    "import { Button } from '../Button'; import '../Button.css'; export default () => <Button/>;",
  );
  const start = () => index.start(loc('src/pages/three.tsx'), page, 'dependencies');
  const before = start();
  expect(before.neighbors.find(({ edge }) => edge.kind === 'stylesheet')?.edge.status).toBe(
    'unverified',
  );
  write('src/Button.css', '.button { color: red; }');
  const after = start();
  expect(after.revision).toBeGreaterThan(before.revision);
  expect(after.neighbors.map(({ node, edge }) => [edge.kind, node.location.file])).toEqual([
    ['import', 'src/Button.tsx'],
    ['stylesheet', 'src/Button.css'],
    ['jsx', 'src/Button.tsx'],
  ]);
  const reverse = index.start(loc('src/Button.tsx', 3), button, 'dependents');
  expect(
    reverse.neighbors.filter(({ node }) => node.id === after.node.id).map(({ edge }) => edge.kind),
  ).toEqual(['import', 'jsx']);
});

test('truncates a path when its edge is removed and the target node still exists', () => {
  const { index, write, button } = fixture();
  const start = () => index.start(loc('src/Button.tsx', 3), button, 'dependencies');
  const root = start();
  const declaration = root.neighbors.find(({ edge }) => edge.kind === 'declaration')!.node;
  const token = index.branch(declaration.id, root.revision, 'dependencies', 'token').neighbors[0]
    .node;
  const trail = [
    { id: declaration.id, direction: 'dependencies', kind: 'declaration' },
    { id: token.id, direction: 'dependencies', kind: 'token' },
    { id: declaration.id, direction: 'dependents', kind: 'token' },
  ];
  const follow = (revision: number, steps = trail) =>
    index.read({ id: root.node.id, revision, direction: 'dependencies', trail: steps });
  expect(follow(root.revision, trail.slice(0, 2))).toMatchObject({ node: token, pathLength: 2 });
  expect(follow(root.revision)).toMatchObject({ node: declaration, pathLength: 3 });
  write('src/Button.module.css', '.button { padding: 0; }');
  const next = start();
  expect(index.branch(token.id, next.revision, 'dependents').node.id).toBe(token.id);
  expect(follow(next.revision)).toMatchObject({ node: declaration, pathLength: 1 });
});
