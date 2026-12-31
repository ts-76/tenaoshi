import { afterEach, expect, test } from 'vite-plus/test';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { contentDigest, MutationService } from '../../packages/server/src/mutation-service.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
const component = 'export default function Card(){return <header>Title</header>}';
const page = "import './page.css';\nexport { default } from './Card';";
const css = '/* preserve */\n';
const bundle = '_next/static/css/app/page.css';

function setup(inject = false) {
  const root = mkdtempSync(join(tmpdir(), 'tenaoshi-next-'));
  roots.push(root);
  mkdirSync(join(root, 'app'));
  const write = (name: string, source: string) => writeFileSync(join(root, name), source);
  const read = (name: string) => readFileSync(join(root, name), 'utf8');
  write('package.json', JSON.stringify({ dependencies: { next: '16' } }));
  write('app/Card.jsx', component);
  write('app/page.jsx', page);
  write('app/page.css', css);
  write('app/other.css', css);
  const history = new HistoryStore();
  const service = new MutationService(root, {
    onPersist: (diffs) => history.push({ description: 'Insert', diffs }),
    rename(from, to) {
      renameSync(from, to);
      if (inject && String(to).endsWith('Card.jsx')) {
        inject = false;
        write('app/page.jsx', page.replace('page.css', 'other.css'));
      }
    },
  });
  const insert = (url = bundle) =>
    service.execute('insert', [
      {
        operationId: 'one',
        filePath: 'app/Card.jsx',
        line: 1,
        column: component.indexOf('<header>') + 1,
        expectedDigest: contentDigest(component),
        change: {
          type: 'insert',
          elementType: 'text',
          styleTarget: { kind: 'next-page', bundle: url },
        },
      },
    ]);
  return { history, service, write, read, insert };
}

test('Next resolves a page stylesheet across a re-export and restores both files together', async () => {
  const f = setup();
  const result = await f.insert();
  expect(result.success, result.error).toBe(true);
  expect(f.read('app/Card.jsx')).toContain('className="card-span"');
  expect(f.read('app/page.css')).toContain('.card-span {');
  expect(f.history.getState().stack).toHaveLength(1);
  expect((await f.service.restoreHistory('restore', f.history, 'undo')).success).toBe(true);
  expect(f.read('app/Card.jsx')).toBe(component);
  expect(f.read('app/page.css')).toBe(css);
});

test.each([
  ['two imports', page + "\nimport './other.css';", bundle],
  ['unrelated component', "import './page.css'; export default () => null;", bundle],
  ['type-only import', "import './page.css'; import type Card from './Card';", bundle],
  ['type-only re-export', "import './page.css'; export { type Card } from './Card';", bundle],
  ['invalid route', page, '_next/static/css/app/../app/page.css'],
  ['missing route', page, '_next/static/css/app/account/page.css'],
  ['layout URL', page, '_next/static/css/app/layout.css'],
  ['changed import during persistence', page, bundle],
])('refuses Next insertion without a stable single target: %s', async (name, entry, url) => {
  const f = setup(name === 'changed import during persistence');
  f.write('app/page.jsx', entry);
  const result = await f.insert(url);
  expect(result.success).toBe(false);
  expect(result.error).toMatch(/INVALID_TARGET|STALE_DIGEST/);
  expect(f.read('app/Card.jsx')).toBe(component);
  expect(f.read('app/page.css')).toBe(css);
  expect(f.read('app/other.css')).toBe(css);
  if (name === 'changed import during persistence') {
    expect(f.read('app/page.jsx')).toBe(page.replace('page.css', 'other.css'));
  }
  expect(f.history.getState().stack).toEqual([]);
});
