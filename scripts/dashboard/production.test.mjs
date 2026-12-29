import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertClean, checkBundle } from './production.mjs';

test('production checks reject blank HTML and editor remnants', () => {
  for (const marker of [
    '  ',
    '<p data-source="App:1:1">',
    'data-source-revision=',
    'data-tenaoshi-defer',
    'tenaoshi:hydrated',
    '/__tenaoshi/ws',
  ]) {
    assert.throws(() => assertClean(marker, 'index.html'), /index.html/);
  }
});

test('a bundle needs nonempty JS and every chunk must be clean', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dashboard-output-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'main.js'), ' ');
  assert.throws(() => checkBundle(dir), /Missing JavaScript/);
  writeFileSync(join(dir, 'main.js'), 'console.log(1)');
  checkBundle(dir);
  writeFileSync(join(dir, 'lazy.mjs'), 'import "tenaoshi/vite-plugin"');
  assert.throws(() => checkBundle(dir), /lazy.mjs/);
});
