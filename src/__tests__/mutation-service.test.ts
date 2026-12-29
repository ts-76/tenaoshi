// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { afterEach, describe, expect, test } from 'vite-plus/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { replyError, type ErrorReply } from '@tenaoshi/core';
import {
  MutationService,
  contentDigest,
  type MutationOperation,
} from '../../packages/server/src/mutation-service.js';
import { historyErrorMessage } from '../../packages/overlay/src/react-editor/session.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { sourcePreview } from '../../packages/server/src/source-preview.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
function fixture(rename?: typeof fs.renameSync, tag: 'button' | 'div' = 'button') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-transaction-'));
  roots.push(root);
  const source = `const A = () => <${tag} className="p-2">A</${tag}>;`;
  for (const file of ['A.tsx', 'B.tsx']) fs.writeFileSync(path.join(root, file), source);
  const history: unknown[] = [];
  const service = new MutationService(root, {
    rename,
    onPersist: (diffs) => {
      history.push(diffs);
    },
  });
  const operation = (file: string, id: string): MutationOperation => ({
    operationId: id,
    filePath: file,
    expectedDigest: contentDigest(source),
    line: 1,
    column: source.indexOf('<' + tag) + 1,
    change: { type: 'class', property: 'padding', value: 16 },
  });
  const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
  return { root, source, service, operation, read, history };
}

describe('Mutation transactions', () => {
  test.each(['external', 'write-failure', 'success'])(
    'restores history safely: %s',
    async (mode) => {
      const f = fixture();
      const store = new HistoryStore();
      let calls = 0;
      const service = new MutationService(f.root, {
        onPersist: (diffs) => store.push({ description: 'Edit two files', diffs }),
        rename: (from, to) => {
          if (mode === 'write-failure' && ++calls === 4) throw new Error('Injected undo failure.');
          fs.renameSync(from, to);
        },
      });
      const result = await service.execute('edit', [
        f.operation('A.tsx', 'one'),
        f.operation('B.tsx', 'two'),
      ]);
      expect(result.success).toBe(true);
      const after = f.read('A.tsx');
      if (mode === 'external')
        fs.writeFileSync(path.join(f.root, 'B.tsx'), '// External edit.\n' + after);
      const expectedB = f.read('B.tsx');
      const restored = await service.restoreHistory('undo', store, 'undo');
      expect(restored.success).toBe(mode === 'success');
      if (mode === 'external') {
        expect(restored.error).toBe('STALE_DIGEST: B.tsx changed outside Tenaoshi.');
        expect(restored.code).toBe('STALE_DIGEST');
        const error = replyError(restored as ErrorReply);
        expect(historyErrorMessage('undo', error)).toContain('manually revert the canvas change');
        expect(historyErrorMessage('redo', error)).toContain('manually reapply the canvas change');
      }
      expect(store.getState().currentIndex).toBe(mode === 'success' ? -1 : 0);
      expect(f.read('A.tsx')).toBe(mode === 'success' ? f.source : after);
      expect(f.read('B.tsx')).toBe(mode === 'success' ? f.source : expectedB);
    },
  );

  test.each(['undo', 'redo'] as const)(
    'keeps external changes if a second file fails during %s',
    async (action) => {
      const f = fixture();
      const store = new HistoryStore();
      const a = path.join(f.root, 'A.tsx');
      const b = fs.realpathSync(path.join(f.root, 'B.tsx'));
      let inject = false;
      const outside = '// external change\n' + f.source;
      const service = new MutationService(f.root, {
        onPersist: (diffs) => store.push({ description: 'Update two files', diffs }),
        rename: (from, to) => {
          if (inject && to === b) {
            fs.writeFileSync(a, outside);
            throw new Error('EACCES: write denied');
          }
          fs.renameSync(from, to);
        },
      });
      expect(
        (await service.execute('edit', [f.operation('A.tsx', 'a'), f.operation('B.tsx', 'b')]))
          .success,
      ).toBe(true);
      if (action === 'redo')
        expect((await service.restoreHistory('prepare', store, 'undo')).success).toBe(true);
      const state = store.getState();
      const beforeB = f.read('B.tsx');
      inject = true;
      const result = await service.restoreHistory('conflict', store, action);
      expect(result.success).toBe(false);
      expect(result.error).toContain('RECOVERY_CONFLICT');
      expect(result.code).toBe('RECOVERY_CONFLICT');
      expect(historyErrorMessage(action, replyError(result as ErrorReply))).toContain(
        'Review all affected files',
      );
      expect(f.read('A.tsx')).toBe(outside);
      expect(f.read('B.tsx')).toBe(beforeB);
      expect(store.getState()).toEqual(state);
      expect(fs.readdirSync(f.root).filter((name) => name.endsWith('.tmp'))).toEqual([]);
    },
  );

  test('gives recovery steps for write errors without masking disconnection messages', () => {
    expect(historyErrorMessage('redo', new Error('ENOSPC: disk full'))).toContain('free space');
    expect(historyErrorMessage('undo', new Error('Disconnected'))).toBe('Disconnected');
  });

  test('resolves same-line targets before a style insertion changes coordinates', async () => {
    const f = fixture();
    const source = 'const A = () => <><button>A</button><button>B</button></>;';
    fs.writeFileSync(path.join(f.root, 'A.tsx'), source);
    const first = {
      ...f.operation('A.tsx', 'one'),
      expectedDigest: contentDigest(source),
      column: source.indexOf('<button') + 1,
      change: { type: 'style', authoringRepresentation: 'tailwind', value: { color: 'red' } },
    };
    const second = {
      ...first,
      operationId: 'two',
      column: source.lastIndexOf('<button') + 1,
      change: { type: 'text', value: 'Second' },
    };
    const result = await f.service.execute('same-line', [first, second]);
    expect(result.success).toBe(true);
    expect(f.read('A.tsx')).toContain('>A</button>');
    expect(f.read('A.tsx')).toContain('>Second</button>');
    expect(
      result.selectionRemaps.filter((remap) => remap.oldSourceId.startsWith('A.tsx:')),
    ).toHaveLength(2);
  });

  test('keeps every file and history unchanged when operation two fails', async () => {
    const f = fixture();
    const second = f.operation('B.tsx', 'two');
    second.change.type = 'unknown';
    const result = await f.service.execute('batch', [f.operation('A.tsx', 'one'), second]);
    expect(result.success).toBe(false);
    expect(result.operationResults.every((item) => !item.ok)).toBe(true);
    expect(f.read('A.tsx')).toBe(f.source);
    expect(f.read('B.tsx')).toBe(f.source);
    expect(f.history).toHaveLength(0);
  });

  test('retries a rename that Windows refuses while another process has the file open', async () => {
    let calls = 0;
    const f = fixture((from, to) => {
      if (++calls <= 2)
        throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
      fs.renameSync(from, to);
    });
    const result = await f.service.execute('busy', [f.operation('A.tsx', 'one')]);
    expect(result.success).toBe(true);
    expect(f.read('A.tsx')).not.toBe(f.source);
  });

  test('says there is nothing to undo or redo instead of reporting a history error', async () => {
    const f = fixture();
    const store = new HistoryStore();
    await expect(f.service.restoreHistory('undo', store, 'undo')).rejects.toThrow(
      /^NOTHING_TO_UNDO: Nothing to undo\.$/,
    );
    await expect(f.service.restoreHistory('redo', store, 'redo')).rejects.toThrow(
      /^NOTHING_TO_REDO: Nothing to redo\.$/,
    );
  });

  test('restores file one when the second rename fails', async () => {
    let calls = 0;
    const f = fixture((from, to) => {
      if (++calls === 2) throw new Error('Injected write failure.');
      fs.renameSync(from, to);
    });
    const result = await f.service.execute('batch', [
      f.operation('A.tsx', 'one'),
      f.operation('B.tsx', 'two'),
    ]);
    expect(result.success).toBe(false);
    expect(f.read('A.tsx')).toBe(f.source);
    expect(f.read('B.tsx')).toBe(f.source);
    expect(f.history).toHaveLength(0);
    expect(fs.readdirSync(f.root).sort()).toEqual(['A.tsx', 'B.tsx']);
  });

  test('returns the same result for a retry without another write', async () => {
    const f = fixture();
    const operations = [f.operation('A.tsx', 'one'), f.operation('B.tsx', 'two')];
    const first = await f.service.execute('batch', operations);
    const second = await f.service.execute('batch', operations);
    expect(first.success).toBe(true);
    expect(second).toEqual(first);
    expect(f.history).toHaveLength(1);
  });

  test('preserves an external edit when the expected digest is stale', async () => {
    const f = fixture();
    fs.writeFileSync(path.join(f.root, 'B.tsx'), '// External edit.\n' + f.source);
    const result = await f.service.execute('batch', [
      f.operation('A.tsx', 'one'),
      f.operation('B.tsx', 'two'),
    ]);
    expect(result.error).toContain('STALE_DIGEST');
    expect(f.read('A.tsx')).toBe(f.source);
    expect(f.read('B.tsx')).toBe('// External edit.\n' + f.source);
    expect(f.history).toHaveLength(0);
  });

  test('reviews the exact text and styles that one multi-file transaction will save', async () => {
    const f = fixture();
    const edits = [
      {
        ...f.operation('A.tsx', 'style'),
        change: { type: 'style', authoringRepresentation: 'tailwind', value: { color: 'red' } },
      },
      { ...f.operation('A.tsx', 'text-a'), change: { type: 'text', value: 'Review & apply' } },
      { ...f.operation('B.tsx', 'text-b'), change: { type: 'text', value: 'Second file' } },
    ];
    const preview = await f.service.preview(edits);
    expect(preview.success).toBe(true);
    expect(f.history).toHaveLength(0);
    expect(f.read('A.tsx')).toBe(f.source);
    expect(f.read('B.tsx')).toBe(f.source);
    expect(fs.readdirSync(f.root).sort()).toEqual(['A.tsx', 'B.tsx']);
    const saved = await f.service.execute('save-review', edits);
    expect(saved.success).toBe(true);
    expect(f.history).toHaveLength(1);
    expect(preview).toEqual({
      success: true,
      files: ['A.tsx', 'B.tsx'].map((file) => ({
        file,
        hunks: [
          {
            beforeStart: 1,
            afterStart: 1,
            lines: [
              { kind: 'remove', text: f.source },
              { kind: 'add', text: f.read(file) },
            ],
          },
        ],
      })),
    });
  });

  test('guards a review and apply against changes to the captured source', async () => {
    const f = fixture();
    const edits = [
      { ...f.operation('A.tsx', 'text'), change: { type: 'text', value: 'Reviewed' } },
    ];
    expect((await f.service.preview(edits)).success).toBe(true);
    const changed = '// Outside the editor.\n' + f.source;
    fs.writeFileSync(path.join(f.root, 'A.tsx'), changed);
    expect(await f.service.preview(edits)).toMatchObject({
      success: false,
      error: expect.stringMatching(/^STALE_DIGEST/),
    });
    expect(await f.service.execute('save-stale-review', edits)).toMatchObject({
      success: false,
      error: expect.stringMatching(/^STALE_DIGEST/),
    });
    expect(f.read('A.tsx')).toBe(changed);
    expect(f.history).toHaveLength(0);
  });

  test('edits and restores base and media-scoped CSS rules in one transaction', async () => {
    const f = fixture();
    const store = new HistoryStore();
    const service = new MutationService(f.root, {
      onPersist: (diffs) => store.push({ description: 'Grid columns', diffs }),
    });
    const original =
      '.steps {\n  grid-template-columns: repeat(3, 1fr);\n}\n\n' +
      '@media (max-width:600px) {\n  .steps { grid-template-columns: 1fr !important; }\n}\n';
    fs.writeFileSync(path.join(f.root, 'page.css'), original);
    const scoped = { selector: '.steps', media: '(max-width: 600px)' };
    const { digest, declarations, important } = service.inspectCssRule('page.css', scoped);
    expect(declarations).toEqual({ 'grid-template-columns': '1fr' });
    expect(important).toEqual(['grid-template-columns']);
    const operation = (
      id: string,
      media: string | null,
      value: string | null,
    ): MutationOperation => ({
      operationId: id,
      filePath: 'page.css',
      expectedDigest: digest,
      line: 1,
      column: 1,
      change: {
        type: 'css-rule',
        value: { selector: scoped.selector, media, property: 'grid-template-columns', value },
      },
    });
    const edits = [
      operation('desktop', null, 'repeat(2, 1fr)'),
      operation('phone', scoped.media, 'minmax(0, 1fr)'),
    ];
    expect(await service.preview(edits)).toMatchObject({
      success: true,
      files: [{ file: 'page.css' }],
    });
    expect(f.read('page.css')).toBe(original);
    expect(await service.execute('apply-css', edits)).toMatchObject({
      success: true,
      selectionRemaps: [],
    });
    const saved = original
      .replace('repeat(3, 1fr)', 'repeat(2, 1fr)')
      .replace('1fr !important', 'minmax(0, 1fr) !important');
    expect(f.read('page.css')).toBe(saved);
    expect(store.getState().stack).toHaveLength(1);
    expect(await service.restoreHistory('undo-css', store, 'undo')).toMatchObject({
      success: true,
    });
    expect(f.read('page.css')).toBe(original);
    expect(await service.restoreHistory('redo-css', store, 'redo')).toMatchObject({
      success: true,
    });
    expect(f.read('page.css')).toBe(saved);
    const clear = {
      ...operation('clear-phone', scoped.media, null),
      expectedDigest: contentDigest(saved),
    };
    expect(await service.execute('clear-responsive-rule', [clear])).toMatchObject({
      success: true,
    });
    expect(service.inspectCssRule('page.css', scoped).declarations).toEqual({});
    expect(service.inspectCssRule('page.css', { ...scoped, media: null }).declarations).toEqual({
      'grid-template-columns': 'repeat(2, 1fr)',
    });
  });

  test('refuses ambiguous, multiple or stale CSS targets before writing other files', async () => {
    const f = fixture();
    const css = '.steps { color: red; }\n.steps { color: green; }\n';
    fs.writeFileSync(path.join(f.root, 'page.css'), css);
    const target = { selector: '.steps', media: null };
    expect(() => f.service.inspectCssRule('page.css', target)).toThrow(/^AMBIGUOUS_TARGET/);
    const operation = (source: string, value: string): MutationOperation => ({
      operationId: 'css',
      filePath: 'page.css',
      expectedDigest: contentDigest(source),
      line: 1,
      column: 1,
      change: { type: 'css-rule', value: { ...target, property: 'color', value } },
    });
    expect(
      await f.service.execute('ambiguous-css', [
        f.operation('A.tsx', 'jsx'),
        operation(css, 'blue'),
      ]),
    ).toMatchObject({ success: false, error: expect.stringMatching(/^AMBIGUOUS_TARGET/) });
    expect(f.read('A.tsx')).toBe(f.source);
    expect(f.read('page.css')).toBe(css);
    const unique = '.steps { color: red; }\n';
    fs.writeFileSync(path.join(f.root, 'page.css'), unique);
    expect(await f.service.execute('stale-css', [operation(css, 'blue')])).toMatchObject({
      success: false,
      error: expect.stringMatching(/^STALE_DIGEST/),
    });
    expect(
      await f.service.execute('multiple-declarations', [operation(unique, 'blue; margin: 0')]),
    ).toMatchObject({ success: false, error: expect.stringMatching(/^INVALID_VALUE/) });
    expect(f.read('page.css')).toBe(unique);
    expect(f.history).toHaveLength(0);
  });

  test.each([
    { type: 'style', value: { width: '40px' } },
    { type: 'layout', authoringRepresentation: 'inline' as const, value: { width: '40px' } },
    { type: 'position', value: { position: 'relative', left: '4px' } },
  ])(
    'refuses $type in preview and a mixed batch without writing files or history',
    async (change) => {
      const f = fixture();
      const edits = [f.operation('A.tsx', 'valid'), { ...f.operation('B.tsx', 'inline'), change }];
      const refusal = { success: false, error: expect.stringMatching(/^INLINE_STYLE_DISABLED:/) };
      expect(await f.service.preview([edits[1]])).toMatchObject(refusal);
      expect(await f.service.execute('no-inline', edits)).toMatchObject({
        ...refusal,
        changedFiles: [],
      });
      expect(f.read('A.tsx')).toBe(f.source);
      expect(f.read('B.tsx')).toBe(f.source);
      expect(f.history).toHaveLength(0);
    },
  );

  test('moves an inline declaration to a new authored class and restores both files on undo and redo', async () => {
    const f = fixture();
    const source = 'const A = () => <button style={{ color: "red" }}>A</button>;';
    const css = '/* authored */\n';
    fs.writeFileSync(path.join(f.root, 'A.tsx'), source);
    fs.writeFileSync(path.join(f.root, 'page.css'), css);
    const store = new HistoryStore();
    const service = new MutationService(f.root, {
      onPersist: (diffs) => store.push({ description: 'Move styles', diffs }),
    });
    const jsx = {
      ...f.operation('A.tsx', 'remove'),
      expectedDigest: contentDigest(source),
      column: source.indexOf('<button') + 1,
    };
    const edits = [
      { ...jsx, change: { type: 'remove-style', value: ['color'], removeEmptyAttribute: true } },
      { ...jsx, operationId: 'append', change: { type: 'append-class', value: 'a-button' } },
      {
        ...f.operation('page.css', 'rule'),
        column: 1,
        expectedDigest: contentDigest(css),
        change: {
          type: 'css-rule',
          value: {
            selector: '.a-button',
            media: null,
            property: 'color',
            value: 'red',
            createBase: true,
          },
        },
      },
    ];
    expect(await service.preview(edits)).toMatchObject({
      success: true,
      files: [{ file: 'A.tsx' }, { file: 'page.css' }],
    });
    expect(await service.execute('move', edits)).toMatchObject({ success: true });
    expect(f.read('A.tsx')).toContain('<button className="a-button">');
    expect(f.read('page.css')).toMatch(/\.a-button\s*\{\s*color: red/);
    expect(await service.restoreHistory('undo-move', store, 'undo')).toMatchObject({
      success: true,
    });
    expect(f.read('A.tsx')).toBe(source);
    expect(f.read('page.css')).toBe(css);
    expect(await service.restoreHistory('redo-move', store, 'redo')).toMatchObject({
      success: true,
    });
    expect(f.read('A.tsx')).not.toContain('style=');
  });

  test('inspects and removes an exact inline property without rewriting a shorthand', async () => {
    const f = fixture();
    const original =
      "const A = () => <button id='card' style={{ padding: '1rem', color: 'var(--tone)', fontWeight: 700 }}>A</button>;";
    fs.writeFileSync(path.join(f.root, 'A.tsx'), original);
    const expectedDigest = contentDigest(original);
    const source = { line: 1, column: original.indexOf('<button') + 1, expectedDigest };
    expect(f.service.inspectInlineStyles('A.tsx', source).declarations).toEqual({
      padding: '1rem',
      color: 'var(--tone)',
      fontWeight: '700',
    });
    const edit = {
      ...f.operation('A.tsx', 'remove'),
      ...source,
      change: { type: 'remove-style', value: ['color', 'paddingTop'] },
    };
    expect(await f.service.preview([edit])).toMatchObject({
      success: true,
      files: [{ file: 'A.tsx' }],
    });
    expect(f.read('A.tsx')).toBe(original);
    expect(await f.service.execute('apply-remove', [edit])).toMatchObject({ success: true });
    expect(f.read('A.tsx')).toBe(original.replace("color: 'var(--tone)', ", ''));
    expect(() => f.service.inspectInlineStyles('A.tsx', source)).toThrow(/^STALE_DIGEST/);
  });

  test.each([false, true])(
    'moves the last inline declaration and respects earlier spreads (%s)',
    async (spread) => {
      const f = fixture();
      const source = `const A = () => <div ${spread ? '{...props} ' : ''}className="card" style={{ marginLeft: '12px' }} />;`;
      const css =
        '.card { margin-left: 8px; margin: 2px; }\n@media (max-width: 600px) { .card { margin-left: 6px; } }\n';
      fs.writeFileSync(path.join(f.root, 'A.tsx'), source);
      const sheet = path.join(f.root, 'page.css');
      fs.writeFileSync(sheet, css);
      const edits: MutationOperation[] = [
        {
          ...f.operation('page.css', 'base'),
          expectedDigest: contentDigest(css),
          column: 1,
          change: {
            type: 'css-rule',
            value: {
              selector: '.card',
              media: null,
              property: 'margin-left',
              value: '12px',
              moveToEnd: true,
            },
          },
        },
        {
          ...f.operation('A.tsx', 'inline'),
          expectedDigest: contentDigest(source),
          column: source.indexOf('<div') + 1,
          change: { type: 'remove-style', value: ['marginLeft'], removeEmptyAttribute: true },
        },
      ];
      expect(await f.service.preview(edits)).toMatchObject({
        success: true,
        files: [{ file: 'page.css' }, { file: 'A.tsx' }],
      });
      const changed = css + '/* changed after review */\n';
      fs.writeFileSync(sheet, changed);
      expect(await f.service.execute('stale-move', edits)).toMatchObject({
        success: false,
        error: expect.stringMatching(/^STALE_DIGEST/),
      });
      expect(f.read('A.tsx')).toBe(source);
      expect(f.read('page.css')).toBe(changed);
      fs.writeFileSync(sheet, css);
      expect(await f.service.execute('move', edits)).toMatchObject({ success: true });
      expect(f.read('page.css')).toBe(
        css.replace('margin-left: 8px; margin: 2px;', 'margin: 2px; margin-left: 12px;'),
      );
      const jsx = f.read('A.tsx');
      expect(jsx).not.toContain('marginLeft');
      if (spread) expect(jsx).toMatch(/\{\.\.\.props\} className="card" style=\{\{\s*\}\}/);
      else expect(jsx).not.toContain('style=');
    },
  );

  test('leaves dynamic inline style declarations unchanged', async () => {
    const f = fixture();
    const original = 'const A = () => <button style={{ ...theme, color: "red" }}>A</button>;';
    fs.writeFileSync(path.join(f.root, 'A.tsx'), original);
    const source = {
      line: 1,
      column: original.indexOf('<button') + 1,
      expectedDigest: contentDigest(original),
    };
    expect(() => f.service.inspectInlineStyles('A.tsx', source)).toThrow(/^UNSUPPORTED_OPERATION/);
    expect(
      await f.service.execute('remove-dynamic', [
        {
          ...f.operation('A.tsx', 'remove'),
          ...source,
          change: { type: 'remove-style', value: ['color'] },
        },
      ]),
    ).toMatchObject({ success: false, error: expect.stringMatching(/^UNSUPPORTED_OPERATION/) });
    expect(f.read('A.tsx')).toBe(original);
  });

  test('whole-text editing preserves dynamic JSX children', async () => {
    const f = fixture();
    const original = 'const A = () => <button>{prefix} suffix</button>;';
    fs.writeFileSync(path.join(f.root, 'A.tsx'), original);
    const source = {
      line: 1,
      column: original.indexOf('<button') + 1,
      expectedDigest: contentDigest(original),
    };
    expect(f.service.inspectInlineStyles('A.tsx', source)).toMatchObject({ textEditable: false });
    const edit = {
      ...f.operation('A.tsx', 'whole-text'),
      ...source,
      change: { type: 'text', value: 'New', wholeLiteral: true },
    };
    expect(await f.service.preview([edit])).toMatchObject({ success: false });
    expect(await f.service.execute('whole-text', [edit])).toMatchObject({ success: false });
    expect(f.read('A.tsx')).toBe(original);
  });

  test('keeps source review compact while preserving exact line positions across edits', () => {
    const before = [
      'remove',
      'keep 1',
      'keep 2',
      'keep 3',
      'omitted unchanged',
      'keep 5',
      'keep 6',
      'replace',
      'keep 8',
    ];
    const after = [...before.slice(1, -2), 'new line A', 'new line B', before.at(-1)];
    const report = sourcePreview([
      { file: 'A.tsx', before: before.join('\n'), after: after.join('\n') },
    ]);
    expect(report[0].hunks.map((hunk) => [hunk.beforeStart, hunk.afterStart])).toEqual([
      [1, 1],
      [6, 5],
    ]);
    expect(
      report[0].hunks.flatMap((hunk) => hunk.lines.filter((line) => line.kind !== 'context')),
    ).toEqual([
      { kind: 'remove', text: 'remove' },
      { kind: 'remove', text: 'replace' },
      { kind: 'add', text: 'new line A' },
      { kind: 'add', text: 'new line B' },
    ]);
    expect(JSON.stringify(report)).not.toContain('omitted unchanged');
    expect(() => sourcePreview([{ file: 'A.tsx', before: 'a', after: 'x\n'.repeat(300) }])).toThrow(
      /^PREVIEW_LIMIT/,
    );
  });
});

test.each([
  'dist/style.css',
  'build/style.scss',
  'out/style.css',
  '.next/style.css',
  '_next/static/css/app/page.css',
  '.nuxt/style.css',
  '.output/style.css',
  '.svelte-kit/style.css',
  '.astro/style.css',
  '.vercel/style.css',
  '.vite/style.css',
  'coverage/style.css',
  '.cache-preview/style.css',
  'assets/index-4f3a9c1b.css',
  'assets/index-DZKQGNSE.css',
  'static/site.aBcD_efG.css',
  'chunks/main-LX_w-XzA.css',
  'static/main.abcdef012345.css',
])(
  'refuses generated stylesheet %s for imported candidates, inserts and both CSS rule writes',
  async (file) => {
    const f = fixture(undefined, 'div');
    const css = '.button { color: red; }';
    const source = `import "./${file}";\n${f.source}`;
    fs.mkdirSync(path.dirname(path.join(f.root, file)), { recursive: true });
    fs.writeFileSync(path.join(f.root, file), css);
    fs.writeFileSync(path.join(f.root, 'A.tsx'), source);
    const location = {
      line: 2,
      column: f.source.indexOf('<div') + 1,
      expectedDigest: contentDigest(source),
    };
    const reason = 'INVALID_TARGET: Tenaoshi does not write generated stylesheets.';
    expect(f.service.inspectStyleSources('A.tsx', location).stylesheets).toMatchObject([
      { file, reason },
    ]);
    expect(() => f.service.inspectCssRule(file, { selector: '.button', media: null })).toThrow(
      reason,
    );
    const insert = {
      type: 'insert',
      elementType: 'rectangle',
      styleTarget: { kind: 'stylesheet', file },
    };
    const result = await f.service.execute('insert', [
      { ...location, filePath: 'A.tsx', operationId: 'insert', change: insert },
    ]);
    expect(result).toMatchObject({ success: false, error: reason });
    for (const createBase of [false, true]) {
      const change = {
        type: 'css-rule',
        value: {
          selector: createBase ? '.new' : '.button',
          media: null,
          property: 'color',
          value: 'blue',
          createBase,
        },
      };
      const result = await f.service.execute(String(createBase), [
        {
          change,
          filePath: file,
          operationId: 'rule',
          line: 1,
          column: 1,
          expectedDigest: contentDigest(css),
        },
      ]);
      expect(result).toMatchObject({ success: false, error: reason });
    }
    expect(f.read('A.tsx')).toBe(source);
    expect(f.read(file)).toBe(css);
    expect(f.history).toHaveLength(0);
  },
);

test('creates a missing compound base rule from its authored media counterpart', async () => {
  const f = fixture();
  const sheet = 'site.css';
  const selector = '.layout > .card';
  const media = '(min-width: 768px)';
  const css = `@media ${media} { ${selector} { padding-left: 8px; } }`;
  fs.writeFileSync(path.join(f.root, sheet), css);
  const location = { filePath: sheet, expectedDigest: contentDigest(css), line: 1, column: 1 };
  const create = {
    ...location,
    operationId: 'base',
    change: {
      type: 'css-rule',
      value: {
        selector,
        media: null,
        property: 'padding',
        value: '16px',
        createBase: true,
        baseOf: { selector, media },
      },
    },
  };
  const edit = {
    ...location,
    operationId: 'media',
    change: {
      type: 'css-rule',
      value: {
        selector,
        media,
        property: 'padding-left',
        value: '24px',
      },
    },
  };
  expect(await f.service.execute('compound-base', [create, edit])).toMatchObject({ success: true });
  expect(f.read(sheet)).toMatch(
    /^\.layout > \.card\s*\{\s*padding: 16px;?\s*\}\s*@media[^]*padding-left: 24px/,
  );
  expect(f.history).toHaveLength(1);
});

test.skipIf(process.platform === 'win32').each(['edit', 'create', 'insert'])(
  'refuses a chmod 0444 stylesheet during %s without changing either file or history',
  async (mode) => {
    const f = fixture(undefined, 'div');
    const sheet = 'site.css';
    const css = '.card { padding: 8px; }';
    fs.writeFileSync(path.join(f.root, sheet), css, { mode: 0o444 });
    const operation =
      mode === 'insert'
        ? {
            ...f.operation('A.tsx', 'insert'),
            change: {
              type: 'insert',
              elementType: 'rectangle',
              styleTarget: { kind: 'stylesheet', file: sheet },
            },
          }
        : {
            filePath: sheet,
            expectedDigest: contentDigest(css),
            line: 1,
            column: 1,
            operationId: mode,
            change: {
              type: 'css-rule',
              value: {
                selector: mode === 'edit' ? '.card' : '.new',
                media: null,
                property: 'padding',
                value: '16px',
                createBase: mode === 'create',
              },
            },
          };
    expect(await f.service.execute(mode, [operation as MutationOperation])).toMatchObject({
      success: false,
      error: expect.stringContaining('read-only'),
      changedFiles: [],
    });
    expect(f.read(sheet)).toBe(css);
    expect(f.read('A.tsx')).toBe(f.source);
    expect(f.history).toHaveLength(0);
  },
);

test.each(['dedicated', 'shared', 'tailwind'] as const)(
  'makes the static parent a containing block during a nested insert using a %s destination',
  async (mode) => {
    const f = fixture();
    const source =
      'const App = () => <><div className="frame" style={{ position: "static" }} />' +
      (mode === 'shared' ? '<div className="frame" />' : '') +
      '</>;';
    const css = '.frame { width: 150px; }';
    fs.writeFileSync(path.join(f.root, 'A.tsx'), source);
    fs.writeFileSync(path.join(f.root, 'site.css'), css);
    const operation: MutationOperation = {
      ...f.operation('A.tsx', 'insert'),
      expectedDigest: contentDigest(source),
      column: source.indexOf('<div') + 1,
      change: {
        type: 'insert',
        elementType: 'rectangle',
        x: 100,
        y: 100,
        parentX: 20,
        parentY: 30,
        styleTarget:
          mode === 'tailwind' ? { kind: 'tailwind' } : { kind: 'stylesheet', file: 'site.css' },
      },
    };
    const result = await f.service.execute('nested-insert', [operation]);
    expect(result, result.error).toMatchObject({ success: true });
    const code = f.read('A.tsx');
    const sheet = f.read('site.css');
    expect(code).not.toContain('style=');
    if (mode === 'tailwind') {
      expect(code).toMatch(/className="frame relative">\s*<div className="[^"]*left-5[^"]*top-/);
      expect(sheet).toBe(css);
    } else {
      expect(sheet).toMatch(/position:\s*absolute;\s*left:\s*20px;\s*top:\s*30px/);
      if (mode === 'shared') {
        expect(code).toContain('className="frame app-div"');
        expect(code).toContain('<div className="frame" />');
        expect(sheet).toContain(css);
        expect(sheet).toMatch(/\.app-div\.frame\s*\{\s*position:\s*relative/);
      } else {
        expect(code).toMatch(/<div className="frame">\s*<div/);
        expect(sheet).toMatch(/\.frame\s*\{[^}]*position:\s*relative/);
      }
    }
    expect(f.history).toHaveLength(1);
  },
);

test.each(['local', 'relative', 'global'] as const)(
  'accounts for %s CSS Module composition in class ownership',
  (mode) => {
    const f = fixture();
    const file = 'A.tsx';
    const source =
      'import styles from "./Card.module.css"; import features from "./Feature.module.css"; ' +
      'const A = () => <><div className={styles.card} /><div className={styles.accent} />' +
      `<div className={${mode === 'relative' ? 'features' : 'styles'}.featured} /></>;`;
    fs.writeFileSync(path.join(f.root, file), source);
    const composition =
      '.featured { composes: card accent' +
      (mode === 'relative'
        ? ' from "./Card.module.css"'
        : mode === 'global'
          ? ' from global'
          : '') +
      '; }';
    fs.writeFileSync(
      path.join(f.root, 'Card.module.css'),
      '.card { width: 80px; } .accent { color: red; }' + (mode !== 'relative' ? composition : ''),
    );
    fs.writeFileSync(
      path.join(f.root, 'Feature.module.css'),
      mode === 'relative' ? composition : '',
    );
    for (const name of ['card', 'accent']) {
      const inspected = f.service.inspectStyleSources(file, {
        line: 1,
        column: source.indexOf(`<div className={styles.${name}}`) + 1,
        expectedDigest: contentDigest(source),
      });
      expect(inspected.cssModules).toEqual([
        expect.objectContaining({ local: name, editable: true }),
      ]);
      expect(inspected.dedicatedClasses).toEqual(mode === 'global' ? [name] : []);
    }
  },
);

test('counts global classes composed by a CSS Module used in another component', () => {
  const f = fixture();
  const file = 'A.tsx';
  const source = 'const A = () => <div className="card accent" />;';
  fs.writeFileSync(path.join(f.root, file), source);
  fs.writeFileSync(
    path.join(f.root, 'Feature.tsx'),
    'import styles from "./Feature.module.css"; const Feature = () => <div className={styles.featured} />;',
  );
  const moduleFile = path.join(f.root, 'Feature.module.css');
  const inspect = () =>
    f.service.inspectStyleSources(file, {
      line: 1,
      column: source.indexOf('<div') + 1,
      expectedDigest: contentDigest(source),
    });
  fs.writeFileSync(moduleFile, '.card { width: 80px; } .featured { composes: card; }');
  expect(inspect().dedicatedClasses).toEqual(['card', 'accent']);
  fs.writeFileSync(moduleFile, '.featured { composes: card from global; }');
  expect(inspect()).toMatchObject({
    staticClasses: ['card', 'accent'],
    cssModules: [],
    dedicatedClasses: ['accent'],
  });
});

test('impact previews only project complete literal class or token value changes', () => {
  const impact = (before: string, after: string) =>
    sourcePreview([{ file: 'app.css', before, after }], { impact: true })[0].impact;
  expect(impact('.card { color: red }', '.card { color: blue }')).toMatchObject({
    selector: '.card',
    property: 'color',
    before: 'red',
    after: 'blue',
  });
  expect(impact(':root{--space:1px}', ':root{--space:2px}')).toMatchObject({
    property: '--space',
    after: '2px',
  });
  expect(impact('.card{color:red}', '.card{color:blue;width:12px}')).toBeUndefined();
  expect(impact('.card{color:red}', '.card{color:var(--primary)}')).toBeUndefined();
});

function cvaFixture(kind: 'base' | 'variant' = 'base') {
  const { root, read } = fixture();
  const usage =
    'import { recipe as styles } from "./barrel"; export const Button = () => <button className={styles({ size: "sm" })} />;';
  const barrel = 'export { button as recipe } from "./styles";';
  const definition =
    'import { cva as make } from "class-variance-authority"; export const button = make("p-2", { variants: { size: { sm: "h-8" } } });';
  const sources = { 'Button.tsx': usage, 'barrel.ts': barrel, 'styles.ts': definition };
  for (const [file, code] of Object.entries(sources)) fs.writeFileSync(path.join(root, file), code);
  const store = new HistoryStore();
  const service = new MutationService(root, {
    onPersist: (diffs) => store.push({ description: 'Edit shared cva styles', diffs }),
  });
  const dependencies = ['barrel.ts', 'styles.ts'].map((file) => ({
    filePath: fs.realpathSync(path.join(root, file)),
    expectedDigest: contentDigest(read(file)),
  }));
  const operation: MutationOperation = {
    operationId: 'cva',
    filePath: 'Button.tsx',
    expectedDigest: contentDigest(usage),
    line: 1,
    column: usage.indexOf('<button') + 1,
    change: {
      type: 'style',
      authoringRepresentation: 'tailwind',
      value: kind === 'base' ? { padding: '16px' } : { height: '40px' },
      cvaTarget: {
        kind,
        definition: 'styles',
        definitionFile: dependencies[1].filePath,
        ...(kind === 'variant' ? { group: 'size', option: 'sm' } : {}),
        imports: [
          {
            from: fs.realpathSync(path.join(root, 'Button.tsx')),
            specifier: './barrel',
            file: dependencies[0].filePath,
          },
          { from: dependencies[0].filePath, specifier: './styles', file: dependencies[1].filePath },
        ],
        dependencies,
      },
    },
  };
  const draft = service.beginStaged();
  service.captureStaged(draft, [operation, ...dependencies]);
  return { root, read, store, service, operation, draft, sources };
}

test.each(['base', 'variant'] as const)(
  'approves an external cva %s edit and restores only the changed file',
  async (kind) => {
    const f = cvaFixture(kind);
    const direct = await f.service.execute('no-review', [f.operation]);
    expect(direct.code).toBe('STALE_DIGEST');
    const review = f.service.reviewStaged(f.draft, [f.operation]);
    expect(review.reviewed, JSON.stringify(review.result)).toBeDefined();
    if (!review.result.success) throw new Error(review.result.error);
    expect(review.result.files.map(({ file }) => file)).toEqual(['styles.ts']);
    const applied = await f.service.execute('apply-cva', [f.operation], review.reviewed);
    expect(applied.success, applied.error).toBe(true);
    expect(applied.changedFiles.map(({ path: file }) => path.basename(file))).toEqual([
      'styles.ts',
    ]);
    expect(f.read('styles.ts')).toContain(kind === 'base' ? '"p-4"' : '"h-10"');
    expect(f.read('Button.tsx')).toBe(f.sources['Button.tsx']);
    const outside = f.sources['barrel.ts'] + '\n// edited independently';
    fs.writeFileSync(path.join(f.root, 'barrel.ts'), outside);
    expect((await f.service.restoreHistory('undo-cva', f.store, 'undo')).success).toBe(true);
    expect(f.read('styles.ts')).toBe(f.sources['styles.ts']);
    expect(f.read('barrel.ts')).toBe(outside);
  },
);

test.each(['Button.tsx', 'barrel.ts', 'styles.ts'] as const)(
  'invalidates cva review and apply when %s changes',
  async (file) => {
    const f = cvaFixture();
    const first = f.service.reviewStaged(f.draft, [f.operation]);
    expect(first.reviewed, JSON.stringify(first.result)).toBeDefined();
    fs.writeFileSync(path.join(f.root, file), f.sources[file] + '\n// outside edit');
    const second = f.service.reviewStaged(f.draft, [f.operation]);
    expect(second.reviewed).toBeUndefined();
    if (!second.result.success) throw new Error(second.result.error);
    expect(second.result.conflict?.reason).toBe('dependency');
    const result = await f.service.execute('stale-cva', [f.operation], first.reviewed);
    expect(result.code).toBe('STALE_DIGEST');
    expect(f.read('styles.ts')).not.toContain('"p-4"');
  },
);

test('publishes a shared cva base and active external variant with their revision chain', () => {
  const f = cvaFixture();
  fs.writeFileSync(path.join(f.root, 'tailwind.config.js'), 'export default {};');
  const sources = f.service.inspectStyleSources('Button.tsx', f.operation, [
    {
      name: 'Button',
      file: 'Button.tsx',
      line: f.operation.line,
      column: f.operation.column,
      props: {},
    },
  ]);
  expect(sources.editScopes?.sharedBases).toEqual([f.operation.change.cvaTarget]);
  expect(sources.editScopes?.variants).toMatchObject([
    {
      definition: 'styles',
      group: 'size',
      option: 'sm',
      shared: true,
      cvaTarget: { kind: 'variant', dependencies: f.operation.change.cvaTarget?.dependencies },
    },
  ]);
});

test('refuses a shared base edit that overlaps a class outside the selected scope', () => {
  const f = cvaFixture();
  f.operation.change.value = { height: '40px' };
  const review = f.service.reviewStaged(f.draft, [f.operation]);
  expect(review.result).toMatchObject({
    success: false,
    error: expect.stringContaining('outside the selected cva scope'),
  });
});

test('remaps JSX on the same line as a changed local shared base', async () => {
  const { root, service, read } = fixture();
  const filePath = 'A.tsx';
  const before =
    'import { cva } from "class-variance-authority"; export const styles = cva("p-2"); export const A = () => <button className={styles()} />;';
  fs.writeFileSync(path.join(root, filePath), before);
  const operation: MutationOperation = {
    operationId: 'local-base',
    filePath,
    expectedDigest: contentDigest(before),
    line: 1,
    column: before.indexOf('<button') + 1,
    change: {
      type: 'style',
      authoringRepresentation: 'tailwind',
      value: { padding: '40px' },
      cvaTarget: { kind: 'base', definition: 'styles', dependencies: [] },
    },
  };
  const draft = service.beginStaged();
  service.captureStaged(draft, [operation]);
  const review = service.reviewStaged(draft, [operation]);
  expect(review.reviewed, JSON.stringify(review.result)).toBeDefined();
  const result = await service.execute('apply-local-base', [operation], review.reviewed);
  expect(result.success, result.error).toBe(true);
  expect(result.selectionRemaps).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        oldSourceId: `A.tsx:1:${operation.column}`,
        newCoordinates: { line: 1, column: read(filePath).indexOf('<button') + 1 },
      }),
    ]),
  );
  expect(read(filePath)).toContain('"p-10"');
});

test('a missing cva barrel preserves the captured draft diff and rejects a previous approval', async () => {
  const f = cvaFixture();
  const approval = f.service.reviewStaged(f.draft, [f.operation]).reviewed;
  expect(approval).toBeDefined();
  fs.unlinkSync(path.join(f.root, 'barrel.ts'));
  const { result, reviewed } = f.service.reviewStaged(f.draft, [f.operation]);
  expect(reviewed).toBeUndefined();
  expect(result).toMatchObject({
    success: true,
    conflict: {
      reason: 'missing',
      file: 'barrel.ts',
      draft: [expect.objectContaining({ file: 'styles.ts' })],
    },
  });
  const applied = await f.service.execute('apply-after-barrel-removal', [f.operation], approval);
  expect(applied.success).toBe(false);
  expect(f.read('styles.ts')).toBe(f.sources['styles.ts']);
});

test.each([false, true])(
  'review captures both definitions when external recipes are composed (reverse=%s)',
  async (reverse) => {
    const f = cvaFixture();
    const sourceFile = f.operation.filePath;
    const code = f.sources['Button.tsx']
      .replace('export const Button', 'import { shape } from "./shape"; export const Button')
      .replace(
        'styles({ size: "sm" })',
        reverse ? 'cn(shape(), styles({ size: "sm" }))' : 'cn(styles({ size: "sm" }), shape())',
      );
    const shape =
      'import { cva } from "class-variance-authority"; export const shape = cva("rounded");';
    fs.writeFileSync(path.join(f.root, sourceFile), code);
    fs.writeFileSync(path.join(f.root, 'shape.ts'), shape);
    fs.writeFileSync(path.join(f.root, 'tailwind.config.js'), 'export default {};');
    const operation = {
      ...f.operation,
      expectedDigest: contentDigest(code),
      column: code.indexOf('<button') + 1,
    };
    const inspected = f.service.inspectStyleSources(sourceFile, operation, [
      {
        name: 'Button',
        file: sourceFile,
        line: 1,
        column: operation.column,
        props: {},
      },
    ]);
    const cvaTarget = inspected.editScopes?.sharedBases?.find(
      ({ definition }) => definition === 'styles',
    );
    expect(cvaTarget?.dependencies.map(({ filePath }) => path.basename(filePath)).sort()).toEqual([
      'barrel.ts',
      'shape.ts',
      'styles.ts',
    ]);
    expect(cvaTarget?.definitionFile).toBe(fs.realpathSync(path.join(f.root, 'styles.ts')));
    if (!cvaTarget) throw new Error('The shared base scope was not offered.');
    operation.change = { ...operation.change, cvaTarget };
    const draft = f.service.beginStaged();
    f.service.captureStaged(draft, [operation, ...cvaTarget.dependencies]);
    const review = f.service.reviewStaged(draft, [operation]);
    expect(review.reviewed, JSON.stringify(review.result)).toBeDefined();
    const result = await f.service.execute('apply-composed-recipe', [operation], review.reviewed);
    expect(result.changedFiles.map(({ path: file }) => path.basename(file))).toEqual(['styles.ts']);
    expect(f.read('shape.ts')).toBe(shape);
    fs.writeFileSync(path.join(f.root, 'shape.ts'), shape + '\n// separate edit');
    expect((await f.service.restoreHistory('undo-composed-recipe', f.store, 'undo')).success).toBe(
      true,
    );
    expect(f.read('styles.ts')).toBe(f.sources['styles.ts']);
    expect(f.read('shape.ts')).toBe(shape + '\n// separate edit');
  },
);

test('a mutated JSX rest spread hides the explicit shared cva scope', () => {
  const f = cvaFixture();
  const sourceFile = f.operation.filePath;
  const code = f.sources['Button.tsx'].replace(
    '() => <button className={styles({ size: "sm" })} />;',
    '({ className, ...rest }) => { rest.className = "p-8"; return <button className={styles({ size: "sm" })} {...rest} />; };',
  );
  fs.writeFileSync(path.join(f.root, sourceFile), code);
  fs.writeFileSync(path.join(f.root, 'tailwind.config.js'), 'export default {};');
  const operation = {
    ...f.operation,
    expectedDigest: contentDigest(code),
    column: code.indexOf('<button') + 1,
  };
  const inspected = f.service.inspectStyleSources(sourceFile, operation, [
    {
      name: 'Button',
      file: sourceFile,
      line: 1,
      column: operation.column,
      props: {},
    },
  ]);
  expect(inspected.editScopes?.sharedBases).toEqual([]);
  expect(inspected.editScopes?.variants).toEqual([]);
  const draft = f.service.beginStaged();
  f.service.captureStaged(draft, [operation, ...operation.change.cvaTarget!.dependencies]);
  expect(f.service.reviewStaged(draft, [operation]).reviewed).toBeUndefined();
  expect(f.read('styles.ts')).toBe(f.sources['styles.ts']);
});

test('an imported cva recipe can forward className to a component from an outer Usage scope', () => {
  const f = cvaFixture();
  const file = f.operation.filePath;
  const code =
    'import { recipe as styles } from "./barrel"; function Button({ className }) { return <button className={className} />; } function Wrapper({ className }) { return <Button className={styles({ className })} />; } export const App = () => <Wrapper />;';
  fs.writeFileSync(path.join(f.root, file), code);
  fs.writeFileSync(path.join(f.root, 'tailwind.config.js'), 'export default {};');
  const location = (name: string, marker: string) => ({
    name,
    file,
    line: 1,
    column: code.indexOf(marker) + 1,
    props: {},
  });
  const inspected = f.service.inspectStyleSources(
    file,
    {
      ...location('button', '<button'),
      expectedDigest: contentDigest(code),
    },
    [location('Button', '<Button'), location('Wrapper', '<Wrapper')],
  );
  expect(inspected.editScopes?.usages[1]).toMatchObject({ name: 'Wrapper', reason: undefined });
});

test('retargeting a cva import symlink blocks approval even when all captured files remain unchanged', async () => {
  const f = cvaFixture();
  const code =
    'import { button as a } from "./styles"; import { button as b } from "./other"; import { button as chosen } from "./alias"; export const Button = () => <button className={cn(a(), b(), chosen())} />;';
  // Keep all three definitions distinct in the expression while resolving the alias to an
  // already captured file. The other export in each file avoids a repeated invocation.
  const a =
    'import { cva } from "class-variance-authority"; export const button = cva("p-2"); export const direct = cva("rounded");';
  const b =
    'import { cva } from "class-variance-authority"; export const button = cva("p-3"); export const direct = cva("font-bold");';
  const usage = code
    .replaceAll('button as a', 'direct as a')
    .replaceAll('button as b', 'direct as b');
  const file = f.operation.filePath;
  const alias = path.join(f.root, 'alias.ts');
  fs.writeFileSync(path.join(f.root, file), usage);
  fs.writeFileSync(path.join(f.root, 'styles.ts'), a);
  fs.writeFileSync(path.join(f.root, 'other.ts'), b);
  fs.writeFileSync(path.join(f.root, 'tailwind.config.js'), 'export default {};');
  fs.symlinkSync('styles.ts', alias);
  const operation = {
    ...f.operation,
    expectedDigest: contentDigest(usage),
    column: usage.indexOf('<button') + 1,
  };
  const scope = f.service
    .inspectStyleSources(file, operation, [
      {
        name: 'Button',
        file,
        line: 1,
        column: operation.column,
        props: {},
      },
    ])
    .editScopes?.sharedBases?.find(({ definition }) => definition === 'chosen');
  if (!scope) throw new Error('Missing chosen shared scope');
  operation.change = { ...operation.change, cvaTarget: scope };
  const draft = f.service.beginStaged();
  f.service.captureStaged(draft, [operation, ...scope.dependencies]);
  const approval = f.service.reviewStaged(draft, [operation]).reviewed;
  expect(approval).toBeDefined();
  fs.unlinkSync(alias);
  fs.symlinkSync('other.ts', alias);
  const conflict = f.service.reviewStaged(draft, [operation]);
  expect(conflict.reviewed).toBeUndefined();
  expect(conflict.result).toMatchObject({
    success: true,
    conflict: {
      reason: 'dependency',
      draft: [expect.objectContaining({ file: 'styles.ts' })],
    },
  });
  expect((await f.service.execute('retargeted-cva', [operation], approval)).code).toBe(
    'STALE_DIGEST',
  );
  expect(f.read('styles.ts')).toBe(a);
  expect(f.read('other.ts')).toBe(b);
});

test.each([false, true])(
  'edits same-named external variants independently (reverse=%s)',
  async (reverse) => {
    const f = cvaFixture();
    const file = f.operation.filePath;
    const recipes = ['styles({ size: "sm" })', 'shape({ size: "sm" })'];
    if (reverse) recipes.reverse();
    const code =
      'import { shape } from "./shape"; ' +
      f.sources['Button.tsx'].replace('styles({ size: "sm" })', 'cn(' + recipes.join(', ') + ')');
    const shape =
      'import { cva } from "class-variance-authority"; export const shape = cva("rounded", { variants: { size: { sm: "shadow-sm" } } });';
    fs.writeFileSync(path.join(f.root, file), code);
    fs.writeFileSync(path.join(f.root, 'shape.ts'), shape);
    fs.writeFileSync(path.join(f.root, 'tailwind.config.js'), 'export default {};');
    const operation = {
      ...f.operation,
      expectedDigest: contentDigest(code),
      column: code.indexOf('<button') + 1,
    };
    const owners = [{ name: 'Button', file, line: 1, column: operation.column, props: {} }];
    const scopes = f.service.inspectStyleSources(file, operation, owners).editScopes;
    expect(scopes?.variants.map(({ definition }) => definition).sort()).toEqual([
      'shape',
      'styles',
    ]);
    for (const [definition, destination, value] of [
      ['styles', 'styles.ts', { height: '40px' }],
      ['shape', 'shape.ts', { boxShadow: 'none' }],
    ] as const) {
      const cvaTarget = scopes?.variants.find(
        (variant) => variant.definition === definition,
      )?.cvaTarget;
      expect(cvaTarget?.definitionFile).toBe(fs.realpathSync(path.join(f.root, destination)));
      if (!cvaTarget) throw new Error('Missing external variant');
      const edit = { ...operation, change: { ...operation.change, value, cvaTarget } };
      const draft = f.service.beginStaged();
      f.service.captureStaged(draft, [edit, ...cvaTarget.dependencies]);
      const approval = f.service.reviewStaged(draft, [edit]);
      expect(approval.result).toMatchObject({
        success: true,
        files: [expect.objectContaining({ file: destination })],
      });
      const apply = await f.service.execute('apply-' + definition, [edit], approval.reviewed);
      expect(apply.changedFiles.map(({ path: file }) => path.basename(file))).toEqual([
        destination,
      ]);
      expect((await f.service.restoreHistory('undo-' + definition, f.store, 'undo')).success).toBe(
        true,
      );
      expect(f.read('styles.ts')).toBe(f.sources['styles.ts']);
      expect(f.read('shape.ts')).toBe(shape);
    }
    const repeated = code.replace('shape({ size: "sm" })', 'styles({ size: "sm" })');
    fs.writeFileSync(path.join(f.root, file), repeated);
    const repeatedTarget = { ...operation, expectedDigest: contentDigest(repeated) };
    expect(
      f.service.inspectStyleSources(file, repeatedTarget, owners).editScopes?.variants,
    ).toEqual([]);
  },
);

test.each([
  ['2', '"2"'],
  ['"2"', '2'],
  ['[2]', '2'],
])('inspects a cva variant with key %s and argument %s', async (key, argument) => {
  const f = cvaFixture('variant');
  const file = f.operation.filePath;
  const usage = f.sources['Button.tsx'].replace('size: "sm"', 'size: ' + argument);
  const definition = f.sources['styles.ts'].replace('sm: "h-8"', key + ': "h-8"');
  fs.writeFileSync(path.join(f.root, file), usage);
  fs.writeFileSync(path.join(f.root, 'styles.ts'), definition);
  fs.writeFileSync(path.join(f.root, 'tailwind.config.js'), 'export default {};');
  const operation = { ...f.operation, expectedDigest: contentDigest(usage) };
  const inspected = f.service.inspectStyleSources(file, operation, [
    {
      name: 'Button',
      file,
      line: 1,
      column: operation.column,
      props: {},
    },
  ]);
  if (key === '[2]') {
    expect(inspected.editScopes?.variants).toEqual([]);
    return;
  }
  const variant = inspected.editScopes?.variants[0];
  expect(variant).toMatchObject({ group: 'size', option: '2', definition: 'styles' });
  if (!variant?.cvaTarget) throw new Error('Missing cva scope');
  operation.change = { ...operation.change, cvaTarget: variant.cvaTarget };
  const draft = f.service.beginStaged();
  f.service.captureStaged(draft, [operation, ...variant.cvaTarget.dependencies]);
  const review = f.service.reviewStaged(draft, [operation]);
  expect(review.result).toMatchObject({
    success: true,
    files: [expect.objectContaining({ file: 'styles.ts' })],
  });
  const applied = await f.service.execute('numeric-variant', [operation], review.reviewed);
  expect(applied.success).toBe(true);
  expect(f.read('styles.ts')).toBe(definition.replace('h-8', 'h-10'));
  expect((await f.service.restoreHistory('undo-numeric', f.store, 'undo')).success).toBe(true);
  expect(f.read('styles.ts')).toBe(definition);
});
