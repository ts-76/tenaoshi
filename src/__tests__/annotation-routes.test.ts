import * as registry from '../../packages/core/src/component-registry.js';
import { DirectToken } from '../../packages/server/src/direct-token.js';
import { PreviewReads } from '../../packages/server/src/preview-reads.js';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import { createAnnotationRoutes } from '../../packages/server/src/annotation-routes.js';
import { AnnotationStore } from '../../packages/server/src/annotation-store.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { MutationService, contentDigest } from '../../packages/server/src/mutation-service.js';

const editorToken = 'editor-test';
const mcpToken = 'mcp-test';
const uiPath = '/__tenaoshi/api/annotations';
const mcpPath = '/__tenaoshi/mcp';
const source = 'export const Header = () => <header>Hero</header>;\n';
const disposals: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposals.splice(0).reverse()) dispose();
});

function fixture(
  options: Pick<Parameters<typeof createAnnotationRoutes>[0], 'direct' | 'previewReads'> = {},
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-annotation-routes-'));
  disposals.push(() => fs.rmSync(root, { force: true, recursive: true }));
  const filename = path.join(root, 'App.tsx');
  fs.writeFileSync(filename, source);
  const history = new HistoryStore();
  const service = new MutationService(root, {
    onPersist: (diffs, _operations, ids) =>
      history.push({ description: 'Apply source', diffs }, ids),
  });
  const store = new AnnotationStore(root, service);
  let app: ReturnType<typeof createAnnotationRoutes>;
  function restart() {
    app = createAnnotationRoutes({ store, editorToken, mcpToken, ...options });
  }
  restart();
  function post(endpoint: string, token: string, body: unknown, headers?: Record<string, string>) {
    return app.request(endpoint, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + token,
        accept: 'application/json, text/event-stream',
        ...headers,
      },
    });
  }
  async function rpc(method: string, params: unknown = {}, headers?: Record<string, string>) {
    const response = await post(
      mcpPath,
      mcpToken,
      { jsonrpc: '2.0', id: 1, method, params },
      headers,
    );
    const payload = await response.text();
    if (response.headers.get('content-type')?.startsWith('text/event-stream')) {
      return JSON.parse(
        payload
          .split('\n')
          .find((line) => line.startsWith('data:'))!
          .slice(5),
      );
    }
    return JSON.parse(payload);
  }
  return {
    store,
    history,
    service,
    restart,
    filename,
    rpc,
    request: (url: string, init?: RequestInit) => app.request(url, init),
    ui: (input: unknown, token = editorToken) => post(uiPath, token, input),
    tool: (name: string, args: Record<string, unknown>) =>
      rpc('tools/call', { name, arguments: args }),
  };
}

const pin = {
  url: '/',
  x: 12,
  y: 24,
  viewportWidth: 700,
  viewportHeight: 600,
  source: 'App.tsx:1:29',
};

test('advertises the annotation tools over authenticated MCP', async () => {
  const f = fixture();
  const initialize = await f.rpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'tenaoshi-test', version: '1.0.0' },
  });
  expect(initialize.result?.capabilities).toMatchObject({ tools: {}, prompts: {} });
  expect(initialize.result?.capabilities.events).toBeUndefined();
  expect(initialize.result?.instructions).toContain('list_annotation_batches');
  expect(initialize.result.instructions).toMatch(/SCSS is inspection-only.*needs_review/);
  const modern = (method: string, name?: string, version = '2026-07-28') =>
    f.rpc(
      method,
      {
        ...(name ? { name, arguments: {} } : {}),
        _meta: {
          'io.modelcontextprotocol/protocolVersion': version,
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      },
      {
        'Mcp-Protocol-Version': version,
        ...(name ? { 'Mcp-Name': name } : {}),
        'Mcp-Method': method,
      },
    );
  const discovery = await modern('server/discover');
  expect(discovery.result?.capabilities).toMatchObject({ tools: {}, prompts: {} });
  expect(discovery.result.supportedVersions).toContain('2026-07-28');
  const listing = (await modern('tools/list')).result;
  for (const response of [discovery.result, listing])
    expect(response).toMatchObject({ ttlMs: expect.any(Number), cacheScope: 'private' });
  expect(listing.tools).toContainEqual(expect.objectContaining({ name: 'get_editor_context' }));
  const context = (await modern('tools/call', 'get_editor_context')).result;
  expect(context.structuredContent).toEqual(
    (await f.tool('get_editor_context', {})).result.structuredContent,
  );
  expect((await modern('tools/list', undefined, '2099-01-01')).error).toMatchObject({
    code: -32022,
    data: { supported: expect.arrayContaining(['2026-07-28']) },
  });
  expect(discovery.result?.capabilities.events).toBeUndefined();
  for (const method of ['events/list', 'events/subscribe', 'events/unsubscribe']) {
    expect((await f.rpc(method)).error?.code).toBe(-32601);
  }
  expect((await f.tool('get_editor_context', {})).result.structuredContent).toMatchObject({
    sharing: 'off',
    preview: null,
    batches: [],
  });
  const tools = await f.rpc('tools/list');
  expect(tools.result.tools.map((tool: { name: string }) => tool.name)).toEqual([
    'confirm_edit_scope',
    'search_design_tokens',
    'analyze_design_tokens',
    'suggest_design_tokens',
    'audit_design_system',
    'list_design_components',
    'list_design_versions',
    'compare_design_versions',
    'compare_design_brands',
    'review_token_candidates',
    'propose_token_choices',
    'review_migration_targets',
    'propose_migration_targets',
    'propose_design_tokens',
    'search_components',
    'get_editor_context',
    'compare_selected_styles',
    'diagnose_responsive',
    'get_selection',
    'get_tree',
    'inspect_element',
    'inspect_css_property',
    'measure_selection',
    'verify_selection',
    'capture_screenshot',
    'list_annotation_batches',
    'get_annotation_batch',
    'begin_annotation_batch',
    'read_annotation_styles',
    'read_annotation_source',
    'propose_jsx_edit',
    'report_annotation_results',
  ]);
  expect((await f.request(mcpPath)).status).toBe(401);
  expect(
    (await f.request(mcpPath, { headers: { authorization: 'Bearer ' + editorToken } })).status,
  ).toBe(401);
  expect(
    (await f.ui({ action: 'create', text: 'Use separate credentials.', anchor: pin }, mcpToken))
      .status,
  ).toBe(401);
  expect(
    (
      await f.request(uiPath, {
        headers: { origin: 'http://other.example', authorization: 'Bearer ' + editorToken },
      })
    ).status,
  ).toBe(403);
});

test('queues one explicit batch for MCP pickup and accepts per-note code review results', async () => {
  const f = fixture();
  const drafts = await Promise.all(
    ['Change the title', 'Change the animation'].map((text) =>
      f.ui({ action: 'create', text, anchor: pin }).then((response) => response.json()),
    ),
  );
  expect((await f.tool('list_annotation_batches', {})).result.structuredContent.batches).toEqual(
    [],
  );
  const ids = drafts.map((response) => response.annotation.id as string);
  const { batchId } = await (await f.ui({ action: 'submit', ids })).json();
  f.restart();
  expect((await f.tool('list_annotation_batches', {})).result.structuredContent.batches).toEqual([
    expect.objectContaining({ batchId, annotationCount: 2 }),
  ]);
  expect(
    (await f.tool('get_annotation_batch', { batchId })).result.structuredContent.annotations,
  ).toEqual(ids.map((id) => expect.objectContaining({ id, status: 'queued' })));
  expect((await (await f.ui({ action: 'submit', ids })).json()).batchId).toBe(batchId);
  expect(
    (await f.tool('begin_annotation_batch', { batchId })).result.structuredContent.annotations[1]
      .status,
  ).toBe('running');
  const sourceInfo = (await f.tool('read_annotation_source', { batchId, file: 'App.tsx' })).result
    .structuredContent;
  expect(sourceInfo.content).toBe(source);
  const changed = source.replace('Hero', 'Welcome');
  const report = await f.tool('report_annotation_results', {
    batchId,
    results: [
      { id: ids[0], status: 'done', message: 'Title updated.' },
      { id: ids[1], status: 'needs_review', message: 'Please specify the easing curve.' },
    ],
    changes: [{ file: 'App.tsx', content: changed, expectedDigest: sourceInfo.expectedDigest }],
  });
  expect(
    report.result.structuredContent.annotations.map((note: { status: string }) => note.status),
  ).toEqual(['done', 'needs_review']);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(source);
  const submitted = async () =>
    JSON.parse(
      (await f.rpc('resources/read', { uri: 'tenaoshi://annotations' })).result.contents[0].text,
    ).batches;
  expect(await submitted()).toEqual([
    {
      batchId,
      createdAt: expect.any(String),
      annotationCount: 2,
      annotations: [
        { id: ids[0], status: 'done' },
        { id: ids[1], status: 'needs_review' },
      ],
    },
  ]);
  expect((await f.tool('list_annotation_batches', {})).result.structuredContent.batches).toEqual(
    [],
  );
  const review = await (await f.ui({ action: 'review', batchId })).json();
  expect(review.files).toHaveLength(1);
  expect((await f.ui({ action: 'apply', batchId })).status).toBe(200);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(changed);
  expect((await f.tool('list_annotation_batches', {})).result.structuredContent.batches).toEqual(
    [],
  );
});

test('scans explicit JSX style attributes and queues only the selected source revision', async () => {
  const f = fixture();
  const root = path.dirname(f.filename);
  const code = [
    'const fake = \'<div style="fake" />\';',
    'export const View = () => <main style={{ color: "red" }}>',
    '  <Widget style={theme.styles} />',
    '  <div style={{}} />',
    '</main>;',
  ].join('\n');
  fs.writeFileSync(f.filename, code);
  fs.mkdirSync(path.join(root, 'node_modules'));
  fs.writeFileSync(path.join(root, 'node_modules', 'ignored.tsx'), code);
  fs.symlinkSync(f.filename, path.join(root, 'linked.tsx'));
  expect((await f.ui({ action: 'scan-inline' }, mcpToken)).status).toBe(401);
  const { scan } = await (await f.ui({ action: 'scan-inline' })).json();
  expect(scan).toMatchObject({
    limited: false,
    skipped: 0,
    items: [
      { file: 'App.tsx', line: 2, element: 'main', preview: 'style={{ color: "red" }}' },
      { file: 'App.tsx', line: 3, element: 'Widget', preview: 'style={theme.styles}' },
      { file: 'App.tsx', line: 4, element: 'div', preview: 'style={{}}' },
    ],
  });
  expect(f.store.list()).toEqual([]);
  const { file, line, column, digest } = scan.items[1];
  const selected = { file, line, column, digest };
  const command = {
    action: 'submit-inline',
    batchId: 'feeab37a-d2f0-4a1a-a0ff-a4dcd3cf7ad0',
    items: [selected],
    viewport: { url: '/', viewportWidth: 800, viewportHeight: 600 },
  };
  fs.writeFileSync(f.filename, code.replace('theme.styles', 'theme.other'));
  expect((await f.ui(command)).status).toBe(409);
  expect(f.store.list()).toEqual([]);
  fs.writeFileSync(f.filename, code);
  expect(
    (await f.ui({ ...command, items: [selected, { ...selected, column: column + 1 }] })).status,
  ).toBe(409);
  expect(f.store.list()).toEqual([]);
  expect((await f.ui(command)).status).toBe(200);
  expect((await f.ui(command)).status).toBe(200);
  const batch = (await f.tool('get_annotation_batch', { batchId: command.batchId })).result
    .structuredContent;
  expect(batch.annotations).toHaveLength(1);
  expect(batch.annotations[0]).toMatchObject({
    status: 'queued',
    anchor: { source: `App.tsx:3:${column}`, kind: 'source', label: '<Widget>' },
  });
  expect(batch.annotations[0].text).toContain('style={theme.styles}');
  expect(f.store.list()).toHaveLength(1);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(code);
});

test('keeps different CSS priorities distinct when matching duplicate declarations', () => {
  const f = fixture();
  fs.writeFileSync(
    f.filename,
    `const view = <>
    <p style="color: red !important" />
    <p style="color: red" />
  </>;`,
  );
  expect(f.store.scanInlineStyles().items.map((item) => item.issues)).toEqual([
    [{ kind: 'color', property: 'color', value: 'red !important' }],
    [{ kind: 'color', property: 'color', value: 'red' }],
  ]);
});

test('counts only individually reportable same-file duplicates', () => {
  const f = fixture();
  fs.writeFileSync(
    f.filename,
    `const view = <>
    <div style="display: grid; display: block" />
    <p style={{display:'grid'}} />
    <span style="display: block" />
    <aside style={{display:'block'}} />
  </>;`,
  );
  const duplicate = { kind: 'duplicate', property: 'display', value: 'block' };
  expect(f.store.scanInlineStyles().items.map((item) => item.issues)).toEqual([
    [{ kind: 'repeated', property: 'display', values: ['grid', 'block'] }],
    [],
    [duplicate],
    [duplicate],
  ]);
});

test('requests the whole repeated property in source order without unrelated styles', async () => {
  const f = fixture();
  const code = `const view = <>
    <main style={{display:'block', color:'red', display:'flex'}} />
    <p style="display: grid !important; display: block; display: grid !important" />
  </>;`;
  fs.writeFileSync(f.filename, code);
  const [main, other] = f.store.scanInlineStyles().items;
  expect(main.issues).toEqual([
    { kind: 'color', property: 'color', value: 'red' },
    { kind: 'repeated', property: 'display', values: ['block', 'flex'] },
  ]);
  expect(other.issues).toEqual([
    {
      kind: 'repeated',
      property: 'display',
      values: ['grid !important', 'block', 'grid !important'],
    },
  ]);
  const { file, line, column, digest } = main;
  const { batchId } = f.store.submitInlineStyles(
    'feeab37a-d2f0-4a1a-a0ff-a4dcd3cf7ad0',
    [{ file, line, column, digest, issue: 1 }],
    { url: '/', viewportWidth: 390, viewportHeight: 844 },
  );
  const { annotations } = (await f.tool('get_annotation_batch', { batchId })).result
    .structuredContent;
  expect(annotations).toHaveLength(1);
  expect(annotations[0].text).toContain('["block","flex"]');
  expect(annotations[0].text).toMatch(/display.*effective value.*intentional fallbacks/);
  expect(annotations[0].text).not.toMatch(/color|"red"|grid/);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(code);
});

test('keeps a final JSX reset in the request and skips incomplete long groups', () => {
  const f = fixture();
  fs.writeFileSync(
    f.filename,
    `const view = <>
    <main style={{display:'block', display:'flex', display:''}} />
    <p style={{display:'', background:'red', background:'blue', background:'${'x'.repeat(161)}'}} />
  </>;`,
  );
  const [main, other] = f.store.scanInlineStyles().items;
  expect(main.issues).toEqual([
    { kind: 'repeated', property: 'display', values: ['block', 'flex', ''] },
  ]);
  expect(other.issues).toEqual([
    { kind: 'color', property: 'background', value: 'red' },
    { kind: 'color', property: 'background', value: 'blue' },
  ]);
  const { file, line, column, digest } = main;
  f.store.submitInlineStyles(
    'feeab37a-d2f0-4a1a-a0ff-a4dcd3cf7ad0',
    [{ file, line, column, digest, issue: 0 }],
    { url: '/', viewportWidth: 390, viewportHeight: 844 },
  );
  expect(f.store.list()[0].text).toContain('["block","flex",""]');
});

test('diagnoses static declarations read-only and scopes the MCP batch to selected issues', async () => {
  const f = fixture();
  const code = `export const View = () => <>
    <main style={{ color: '#f00', paddingLeft: 12, margin: -4, gap: 0, ...props, backgroundColor: theme.bg }} />
    <aside style="padding-left: 12px; padding-left: 8px; color: #f00; margin: var(--space)" />
    <Widget style={getStyle()} />
  </>;`;
  fs.writeFileSync(f.filename, code);
  const { scan } = await (await f.ui({ action: 'scan-inline' })).json();
  expect(scan.items.map((item: { issues: unknown[] }) => item.issues)).toEqual([
    [
      { kind: 'color', property: 'color', value: '#f00' },
      { kind: 'duplicate', property: 'color', value: '#f00' },
      { kind: 'spacing', property: 'padding-left', value: '12' },
      { kind: 'spacing', property: 'margin', value: '-4' },
    ],
    [
      { kind: 'spacing', property: 'padding-left', value: '12px' },
      { kind: 'spacing', property: 'padding-left', value: '8px' },
      { kind: 'color', property: 'color', value: '#f00' },
      { kind: 'duplicate', property: 'color', value: '#f00' },
      { kind: 'repeated', property: 'padding-left', values: ['12px', '8px'] },
    ],
    [],
  ]);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(code);
  const { file, line, column, digest } = scan.items[0];
  const target = { file, line, column, digest };
  const command = {
    action: 'submit-inline',
    batchId: 'feeab37a-d2f0-4a1a-a0ff-a4dcd3cf7ad0',
    items: [
      { ...target, issue: 0 },
      { ...target, issue: 2 },
    ],
    viewport: { url: '/', viewportWidth: 390, viewportHeight: 844 },
  };
  expect(
    (await f.ui({ ...command, items: [...command.items, { ...target, issue: 99 }] })).status,
  ).toBe(409);
  fs.writeFileSync(f.filename, code + '\n');
  expect((await f.ui(command)).status).toBe(409);
  expect(f.store.list()).toEqual([]);
  fs.writeFileSync(f.filename, code);
  expect((await f.ui(command)).status).toBe(200);
  const { annotations } = (await f.tool('get_annotation_batch', { batchId: command.batchId }))
    .result.structuredContent;
  expect(annotations).toHaveLength(2);
  expect(annotations[0].text).toContain('hardcoded color');
  expect(annotations[1].text).toContain('padding-left');
  expect(JSON.stringify(annotations)).not.toMatch(/margin|duplicate|theme.bg|aside/);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(code);
});

test('only resolves the selected CSS and captured viewport for the requested batch', async () => {
  const f = fixture();
  const code = `import './app.css';
export const App = () => <>
<button className="action" style={{color:'red'}} />
<div className="private" style={{color:'blue'}} />
</>;`;
  fs.writeFileSync(f.filename, code);
  fs.writeFileSync(
    path.join(path.dirname(f.filename), 'app.css'),
    '.action, .private { color:red } .private { color:blue } @media (width < 600px) { .action { width:80px } }',
  );
  const [item] = f.store.scanInlineStyles().items;
  const { file, line, column, digest } = item;
  const { batchId } = f.store.submitInlineStyles(
    'feeab37a-d2f0-4a1a-a0ff-a4dcd3cf7ad0',
    [{ file, line, column, digest }],
    { url: '/', viewportWidth: 390, viewportHeight: 844 },
  );
  const other = f.store.create('Private note', { ...pin, source: 'App.tsx:4:1' });
  const invalid = await f.tool('begin_annotation_batch', { batchId, unexpected: true });
  expect(invalid.result.isError).toBe(true);
  expect(JSON.stringify(invalid.result.content)).toContain('unexpected');
  const batch = (await f.tool('begin_annotation_batch', { batchId })).result.structuredContent;
  expect(JSON.stringify(batch)).not.toMatch(/blue|Private note/);
  const args = { batchId, annotationId: batch.annotations[0].id };
  const result = (await f.tool('read_annotation_styles', args)).result.structuredContent;
  expect(result).toMatchObject({
    viewportWidth: 390,
    rules: [
      { selector: '.action', sharedSelector: true, media: null, declarations: ['color:red'] },
      { selector: '.action', media: '(width < 600px)', declarations: ['width:80px'] },
    ],
  });
  expect(
    (await f.tool('read_annotation_styles', { ...args, annotationId: other.id })).result.isError,
  ).toBe(true);
  fs.writeFileSync(f.filename, '\n' + code);
  expect((await f.tool('read_annotation_styles', args)).result.isError).toBe(true);
});

test('approves independent groups once and keeps dependent files atomic on conflicts', async () => {
  const f = fixture();
  const root = path.dirname(f.filename);
  const a = f.store.create('Change both files', pin);
  const b = f.store.create('Change another component', pin);
  const { batchId } = f.store.submit([a.id, b.id]);
  fs.writeFileSync(path.join(root, 'Other.tsx'), source);
  fs.writeFileSync(path.join(root, 'Title.tsx'), source);
  const changes = ['App.tsx', 'Title.tsx', 'Other.tsx'].map((file, index) => ({
    ...f.store.readSource(batchId, file),
    annotationId: index === 2 ? b.id : a.id,
    content: '// changed\n' + source,
  }));
  const results = [a, b].map((note) => ({ id: note.id, status: 'done', message: 'Updated' }));
  const report = await f.tool('report_annotation_results', { batchId, results, changes });
  expect(report.result.isError).not.toBe(true);
  const review = async () => (await (await f.ui({ action: 'review', batchId })).json()).groups;
  const apply = async (groups?: string[]) =>
    (await f.ui({ action: 'apply', batchId, groups })).status;
  expect((await review())[0].files).toHaveLength(2);
  expect(await apply()).toBe(409);
  expect(await apply([batchId])).toBe(409);
  fs.writeFileSync(path.join(root, 'Title.tsx'), '// external\n' + source);
  expect(await apply([a.id])).toBe(409);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(source);
  expect((await review())[0].error).toContain('STALE_DIGEST');
  expect(await apply([b.id])).toBe(200);
  expect(fs.readFileSync(path.join(root, 'Other.tsx'), 'utf8')).toBe(changes[2].content);
  expect(f.store.list().map((note) => note.status)).toEqual(['done', 'applied']);
  expect(await apply([b.id])).toBe(409);
  expect(await review()).toHaveLength(1);
  fs.writeFileSync(path.join(root, 'Title.tsx'), source);
  expect(await apply([a.id])).toBe(200);
  expect(f.store.list().map((note) => note.status)).toEqual(['applied', 'applied']);
});

test('follow-ups cannot authorize a different button at the old coordinates', async () => {
  const f = fixture();
  const buttons = ['<button className="first" />', '<button className="second" />'];
  const view = () =>
    `import './buttons.css';\nexport const View = () => <>\n${buttons.join('\n')}\n</>;`;
  fs.writeFileSync(f.filename, view());
  fs.writeFileSync(
    path.join(path.dirname(f.filename), 'buttons.css'),
    '@import "tailwindcss"; .first { color:red } .second { color:blue }',
  );
  const note = f.store.create(
    'First',
    { ...pin, source: 'App.tsx:3:1' },
    contentDigest(fs.readFileSync(f.filename, 'utf8')),
  );
  const { batchId } = f.store.submit([note.id]);
  expect(f.store.readStyles(batchId, note.id).rules).toMatchObject([{ selector: '.first' }]);
  f.store.report(batchId, [{ id: note.id, status: 'needs_review', message: 'Please clarify' }]);
  buttons.reverse();
  fs.writeFileSync(f.filename, view());
  for (const sourceDigest of [note.sourceDigest, null, undefined]) {
    const { annotation } = await (
      await f.ui({ action: 'create', text: 'Follow-up', anchor: note.anchor, sourceDigest })
    ).json();
    const next = f.store.submit([annotation.id]);
    expect(() => f.store.readStyles(next.batchId, annotation.id)).toThrow(
      sourceDigest ? /STALE_DIGEST/ : /verified source/,
    );
  }
});

test.each(['vue', 'svelte', 'astro', 'html'])('makes unsupported %s lookup explicit', (ext) => {
  const f = fixture();
  const file = 'Card.' + ext;
  fs.writeFileSync(
    path.join(path.dirname(f.filename), file),
    '<link rel="stylesheet" href="./card.css"><button class="card"/>',
  );
  const note = f.store.create('Card', { ...pin, source: file + ':1:42' });
  const { batchId } = f.store.submit([note.id]);
  expect(() => f.store.readStyles(batchId, note.id)).toThrow(/JSX imports only/);
});

test.each(['first', 'second', 'both'])(
  'shared file approval preserves disjoint changes and blocks conflicts (%s)',
  async (order) => {
    const f = fixture();
    const original =
      'export const View = () => <><button>First</button><button>Second</button></>;\n';
    fs.writeFileSync(f.filename, original);
    const ids = ['First', 'Second'].map((text) => f.store.create(text, pin).id);
    const { batchId } = f.store.submit(ids);
    const base = f.store.readSource(batchId, 'App.tsx');
    const results = ids.map((id) => ({ id, status: 'done' as const, message: 'Updated' }));
    const changes = ids.map((annotationId, index) => ({
      ...base,
      annotationId,
      content:
        index === 0 ? original.replace('First', 'Longer title') : original.replace('Second', 'B'),
    }));
    expect(() =>
      f.store.report(batchId, results, [
        changes[0],
        { ...changes[1], content: original.replace('First', 'Short') },
      ]),
    ).toThrow(/Overlapping/);
    expect(() =>
      f.store.report(batchId, results, [
        changes[0],
        { ...changes[1], expectedDigest: '0'.repeat(64) },
      ]),
    ).toThrow(/STALE_DIGEST/);
    const report = await f.tool('report_annotation_results', { batchId, results, changes });
    expect(report.result.isError).not.toBe(true);
    expect(await f.store.reviewGroups(batchId)).toHaveLength(2);
    const index = order === 'first' ? 0 : 1;
    const selected = order === 'both' ? ids : [ids[index]];
    await f.store.apply(batchId, selected);
    if (order !== 'both') {
      expect(fs.readFileSync(f.filename, 'utf8')).toBe(changes[index].content);
      const root = path.dirname(f.filename);
      const reopened = new AnnotationStore(root, new MutationService(root));
      const remaining = await reopened.reviewGroups(batchId);
      expect(remaining).toHaveLength(1);
      expect(remaining[0].files).toHaveLength(1);
      const external = '// external\n' + changes[index].content;
      fs.writeFileSync(f.filename, external);
      await expect(reopened.apply(batchId, [ids[1 - index]])).rejects.toThrow(/STALE_DIGEST/);
      expect(fs.readFileSync(f.filename, 'utf8')).toBe(external);
      fs.writeFileSync(f.filename, changes[index].content);
      await reopened.apply(batchId, [ids[1 - index]]);
    }
    expect(fs.readFileSync(f.filename, 'utf8')).toBe(
      original.replace('First', 'Longer title').replace('Second', 'B'),
    );
    expect(f.store.list().map((note) => note.status)).toEqual(['applied', 'applied']);
  },
);

test.each(['css', 'scss'])(
  'scopes local CSS Module selectors in %s to the selected class',
  async (ext) => {
    const f = fixture();
    const file = 'Card.module.' + ext;
    fs.writeFileSync(
      f.filename,
      `import styles from './${file}';
export const View = () => <>
<button className={styles.card} />
<button className={styles.other} />
</>;`,
    );
    fs.writeFileSync(
      path.join(path.dirname(f.filename), file),
      `${ext === 'scss' ? '// SCSS comment\n' : ''}
.card { color:red }
:global(.card) { color:blue }
.other { display:none }
.card:hover { opacity:0 }
@media (width < 600px) { :local(.card), :local(.other) { width:80px } }
`,
    );
    const note = f.store.create(
      'Inspect card',
      { ...pin, source: 'App.tsx:3:1' },
      contentDigest(fs.readFileSync(f.filename, 'utf8')),
    );
    const { batchId } = f.store.submit([note.id]);
    const result = (await f.tool('read_annotation_styles', { batchId, annotationId: note.id }))
      .result.structuredContent;
    expect(result.rules).toEqual([
      { file, selector: '.card', sharedSelector: false, media: null, declarations: ['color:red'] },
      {
        file,
        selector: ':local(.card)',
        sharedSelector: true,
        media: '(width < 600px)',
        declarations: ['width:80px'],
      },
    ]);
  },
);

test('SCSS-dependent edits can be reported for review without a partial proposal', async () => {
  const f = fixture();
  const file = 'Card.module.scss';
  fs.writeFileSync(path.join(path.dirname(f.filename), file), '.card {color:red}');
  const note = f.store.create('Move inline style into SCSS', pin);
  const { batchId } = f.store.submit([note.id]);
  expect((await f.tool('read_annotation_source', { batchId, file })).result.isError).toBe(true);
  const report = await f.tool('report_annotation_results', {
    batchId,
    results: [{ id: note.id, status: 'done', message: 'Moved' }],
    changes: [{ file, expectedDigest: '0'.repeat(64), content: '.card {color:blue}' }],
  });
  expect(report.result.isError).toBe(true);
  const result = await f.tool('report_annotation_results', {
    batchId,
    results: [{ id: note.id, status: 'needs_review', message: 'SCSS requires manual editing.' }],
  });
  expect(result.result.structuredContent).toMatchObject({
    proposedFiles: [],
    annotations: [{ status: 'needs_review', hasProposal: false }],
  });
});

test('preserves enclosing cascade layers without treating unrelated conditions as base CSS', async () => {
  const f = fixture();
  const code = `import './card.css';
export const Card = () => <button className="card" />;`;
  fs.writeFileSync(f.filename, code);
  fs.writeFileSync(
    path.join(path.dirname(f.filename), 'card.css'),
    `
 @layer base, components;
 @layer components {
   .card { color:red }
   .other { color:black }
   @media (width < 600px) { @layer small { .card { width:80px } } }
 }
 @layer { .card { display:flex } }
 @supports (display:grid) { @layer grid { .card { display:grid } } }
 .other { .card { opacity:0 } }
 `,
  );
  const note = f.store.create(
    'Inspect card',
    { ...pin, source: 'App.tsx:2:27' },
    contentDigest(code),
  );
  const { batchId } = f.store.submit([note.id]);
  const result = (await f.tool('read_annotation_styles', { batchId, annotationId: note.id })).result
    .structuredContent;
  expect(result.layerOrderHint).toMatch(/@layer order statements and stylesheet load order/);
  expect(result.rules).toMatchObject([
    { layers: ['components'], media: null, declarations: ['color:red'] },
    { layers: ['components', 'small'], media: '(width < 600px)', declarations: ['width:80px'] },
    { layers: [''], media: null, declarations: ['display:flex'] },
  ]);
});

test('CSS comparisons stay independent through partial approval and reject stale bases', async () => {
  const f = fixture();
  const file = 'colors.css';
  const filename = path.join(path.dirname(f.filename), file);
  const original = 'h1 { color: red; }\nh2 { width: 120px; }';
  fs.writeFileSync(filename, original);
  const ids = ['Title', 'Width'].map((t) => f.store.create(t, pin).id);
  const { batchId } = f.store.submit(ids);
  const source = f.store.readSource(batchId, file);
  f.store.report(
    batchId,
    ids.map((id) => ({ id, status: 'done', message: 'Changed' })),
    ids.map((annotationId, i) => ({
      ...source,
      annotationId,
      content: i ? original.replace('120px', '240px') : original.replace('red', 'blue'),
    })),
  );
  const groups = await f.store.reviewGroups(batchId);
  expect(groups.map((g) => g.css?.after)).toEqual(['blue', '240px']);
  expect(fs.readFileSync(filename, 'utf8')).toBe(original);
  await f.store.apply(batchId, [ids[0]]);
  expect(fs.readFileSync(filename, 'utf8')).toBe(original.replace('red', 'blue'));
  const remaining = await f.store.reviewGroups(batchId);
  expect(remaining).toHaveLength(1);
  expect(remaining[0].css).toMatchObject({
    selector: 'h2',
    property: 'width',
    before: '120px',
    after: '240px',
  });
  fs.appendFileSync(filename, '/* outside */');
  const [stale] = await f.store.reviewGroups(batchId);
  expect(stale.css).toBeUndefined();
  expect(stale.error).toContain('STALE_DIGEST');
});

test('unsupported CSS changes stay diff-only', async () => {
  const { annotationCss } = await import('../../packages/server/src/annotation-css.js');
  for (const [before, after] of [
    ['h1{padding:4px;-webkit-padding-start:4px}', 'h1{padding:12px;-webkit-padding-start:4px}'],
    ['h1{margin:4px;-webkit-margin-before:4px}', 'h1{margin:12px;-webkit-margin-before:4px}'],
    ['h1{padding:4px;padding-left:4px}', 'h1{padding:12px;padding-left:4px}'],
    ['h1{margin:0;MARGIN-INLINE:0}', 'h1{margin:12px;MARGIN-INLINE:0}'],
    ['h1{gap:4px;column-gap:4px}', 'h1{gap:12px;column-gap:4px}'],
    ['h1{border-color:red;border-left:red}', 'h1{border-color:blue;border-left:red}'],
    ['h1{color:red}', 'h1{color:red;background:url(/external)}'],
    ['h1{color:red;width:1px}', 'h1{color:blue;width:2px}'],
    ['h1{color:red}h1{color:green}', 'h1{color:blue}h1{color:green}'],
    ['h1{--image:none}', 'h1{--image:url(https://example.org/image)}'],
    ['@media (width<600px){h1{color:red}}', '@media (width<600px){h1{color:blue}}'],
    ['h1{color:red}', 'h1{color:blue!important}'],
  ]) {
    const source = { file: 'app.css', expectedDigest: contentDigest(before), content: before };
    expect(annotationCss(source, { ...source, content: after })).toBeUndefined();
  }
});

test('only the editor can stage a bounded image and staging writes nothing', async () => {
  const f = fixture();
  const send = (token: string, body: Uint8Array<ArrayBuffer>) =>
    f.request(uiPath, {
      method: 'PUT',
      headers: { Authorization: 'Bearer ' + token, 'X-Tenaoshi-Image': 'photo.png' },
      body,
    });
  const image = new Uint8Array(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  );
  expect((await send(mcpToken, image)).status).toBe(401);
  expect((await send(editorToken, new Uint8Array(5 * 1024 * 1024 + 1))).status).toBe(413);
  expect((await send(editorToken, image)).status).toBe(200);
  expect(fs.existsSync(path.join(path.dirname(f.filename), 'public'))).toBe(false);
});

test('isolates JSX and CSS by approval group and refuses stale mixed writes', async () => {
  const f = fixture();
  const root = path.dirname(f.filename);
  const sheet = path.join(root, 'site.css');
  fs.writeFileSync(sheet, 'header { color: red }');
  fs.writeFileSync(path.join(root, 'Other.tsx'), source);
  fs.writeFileSync(path.join(root, 'other.css'), 'header { color: red }');
  const ids = ['Title', 'Other'].map((t) => f.store.create(t, pin).id);
  const { batchId } = f.store.submit(ids);
  const edit = (file: string, index: number, content: string) => ({
    ...f.store.readSource(batchId, file),
    annotationId: ids[index],
    content,
  });
  f.store.report(
    batchId,
    ids.map((id) => ({ id, status: 'done', message: 'Changed' })),
    [
      edit('App.tsx', 0, source.replace('Hero', 'Title')),
      edit('site.css', 0, 'header { color: blue }'),
      edit('Other.tsx', 1, source.replace('Hero', '{run()}')),
      edit('other.css', 1, 'header { color: green }'),
    ],
  );
  const groups = await f.store.reviewGroups(batchId);
  expect(groups.find((g) => g.id === ids[0])).toMatchObject({
    jsx: { items: [{ after: 'Title' }] },
    css: { after: 'blue' },
  });
  const other = groups.find((g) => g.id === ids[1]);
  expect(other?.previewReason).toBe('jsx');
  expect(other?.css).toBeUndefined();
  expect(other?.jsx).toBeUndefined();
  fs.appendFileSync(sheet, '/* external */');
  await expect(f.store.apply(batchId, [ids[0]])).rejects.toThrow(/STALE_DIGEST/);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(source);
  expect(fs.readFileSync(sheet, 'utf8')).toBe('header { color: red }/* external */');
});

const markup =
  'export const App = () => <main><div><span>A</span></div><section><b>B</b></section></main>;\n';
async function pinnedJsx(marker: string, code = markup) {
  const f = fixture();
  fs.writeFileSync(f.filename, code);
  const at = (token: string) => ({ line: 1, column: code.indexOf(token) + 1 });
  const point = at(marker);
  const anchor = { ...pin, source: 'App.tsx:1:' + point.column + ':abcd' };
  const annotationId = (
    await (
      await f.ui({ action: 'create', text: 'Edit JSX', anchor, sourceDigest: contentDigest(code) })
    ).json()
  ).annotation.id;
  const { batchId } = await (await f.ui({ action: 'submit', ids: [annotationId] })).json();
  const file = 'App.tsx';
  const { expectedDigest } = (await f.tool('read_annotation_source', { batchId, file })).result
    .structuredContent;
  const propose = async (args: Record<string, unknown>) =>
    (
      await f.tool('propose_jsx_edit', {
        batchId,
        annotationId,
        file,
        expectedDigest,
        ...point,
        ...args,
      })
    ).result;
  return {
    ...f,
    at,
    batchId,
    annotationId,
    propose,
    read: () => fs.readFileSync(f.filename, 'utf8'),
  };
}

test.each(['insert', 'duplicate', 'move', 'extract'])(
  'MCP %s returns the reviewed diff and requires approval before a reversible write',
  async (operation) => {
    const f = await pinnedJsx(operation === 'insert' ? '<section>' : '<span>');
    const { batchId, annotationId } = f;
    const args =
      operation === 'extract'
        ? { name: 'Badge' }
        : operation === 'insert'
          ? { index: 1, jsx: '<em>C</em>' }
          : { index: 0, parent: f.at('<section>') };
    const result = await f.propose({ operation, ...args });
    expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
    expect(f.read()).toBe(markup);
    const review = await (await f.ui({ action: 'review', batchId })).json();
    expect(review.groups[0].canReject).toBe(true);
    expect(result.structuredContent.files).toEqual(review.files);
    expect(review.files[0].hunks.length).toBeGreaterThan(0);
    const apply = { action: 'apply', batchId, groups: [annotationId] };
    expect((await f.ui(apply, mcpToken)).status).toBe(401);
    expect(f.read()).toBe(markup);
    expect((await f.ui(apply)).status).toBe(200);
    const changed = f.read();
    if (operation === 'extract') {
      expect(changed).toContain('<div><Badge /></div>');
      expect(changed).toContain('function Badge()');
      expect(changed).toContain('<span>A</span>');
    } else if (operation === 'insert')
      expect(changed).toBe(markup.replace('</section>', '<em>C</em></section>'));
    else
      expect(changed).toBe(
        (operation === 'move' ? markup.replace('<span>A</span>', '') : markup).replace(
          '<b>',
          '<span>A</span><b>',
        ),
      );
    expect((await f.service.restoreHistory('undo', f.history, 'undo')).success).toBe(true);
    expect(f.read()).toBe(markup);
    expect((await f.ui({ action: 'reject-jsx', batchId, annotationId })).status).toBe(409);
    expect((await f.service.restoreHistory('redo', f.history, 'redo')).success).toBe(true);
    expect(f.read()).toBe(changed);
  },
);

test('rejecting a pending JSX proposal prevents stale approval and MCP replay', async () => {
  const f = await pinnedJsx('<div>');
  const { batchId, annotationId } = f;
  const args = { operation: 'insert', index: 0, jsx: '<em>New</em>' };
  expect((await f.propose(args)).isError).toBeFalsy();
  const reject = { action: 'reject-jsx', batchId, annotationId };
  expect((await f.ui(reject, mcpToken)).status).toBe(401);
  expect((await f.ui(reject)).status).toBe(200);
  expect((await f.ui({ action: 'apply', batchId, groups: [annotationId] })).status).toBe(409);
  expect((await f.propose(args)).isError).toBe(true);
  expect(f.read()).toBe(markup);
});

test.each([
  markup.replace('A</', 'changed</'),
  markup.replace('<section>', '<article>').replace('</section>', '</article>'),
])(
  'JSX proposals reject unpinned targets, dynamic markup and stale revisions at both stages (%s)',
  async (external) => {
    const f = await pinnedJsx('<section>');
    const args = { operation: 'insert', index: 0, jsx: '<em>C</em>' };
    for (const invalid of [
      { apply: true },
      { file: 'other.tsx' },
      f.at('<div>'),
      { expectedDigest: 'a'.repeat(64) },
      { index: 5 },
      { jsx: '<b>{x}</b>' },
      { jsx: '<b/>; run()' },
      { jsx: '<Widget />' },
      { jsx: '<div><header><footer/></header></div>' },
      { jsx: '<span onClick={fn}/>' },
    ])
      expect((await f.propose({ ...args, ...invalid })).isError, JSON.stringify(invalid)).toBe(
        true,
      );
    fs.writeFileSync(f.filename, external);
    expect((await f.propose(args)).isError).toBe(true);
    expect((await f.propose({ ...args, expectedDigest: contentDigest(external) })).isError).toBe(
      true,
    );
    fs.writeFileSync(f.filename, markup);
    expect((await f.propose(args)).isError).toBeFalsy();
    fs.writeFileSync(f.filename, external);
    expect((await f.ui({ action: 'apply', batchId: f.batchId })).status).toBe(409);
    expect(f.read()).toBe(external);
  },
);

test('MCP refuses cycles, invalid block placement, ambiguous children and cross-scope moves', async () => {
  const code = markup.replace(
    '</main>',
    '<p></p><aside>{items}</aside>{ok && <article></article>}</main>',
  );
  const f = await pinnedJsx('<div>', code);
  for (const marker of ['<div>', '<span>', '<p>', '<aside>', '<article>']) {
    const result = await f.propose({ operation: 'move', parent: f.at(marker), index: 0 });
    expect(result.isError, marker).toBe(true);
  }
  expect(f.read()).toBe(code);
});

test.each([' ', '&nbsp;', '\t', '\n  &nbsp;\n', '&#10;', '&#xA;', '&#13;', '\n  &#32;\n'])(
  'MCP preserves rendered JSX separators %j by refusing ambiguous edits',
  async (separator) => {
    const code =
      '<main><section></section><p><span>A</span>' + separator + '<span>B</span></p></main>';
    const f = await pinnedJsx('<span>', code);
    for (const edit of [
      { operation: 'move', parent: f.at('<p>'), index: 2 },
      { operation: 'move', parent: f.at('<section>'), index: 0 },
      { operation: 'duplicate', parent: f.at('<p>'), index: 1 },
    ]) {
      expect((await f.propose(edit)).isError).toBe(true);
    }
    const g = await pinnedJsx('<p>', code);
    expect((await g.propose({ operation: 'insert', jsx: '<em>C</em>', index: 1 })).isError).toBe(
      true,
    );
    expect(f.store.getBatch(f.batchId).changes).toBeUndefined();
    expect(f.read()).toBe(code);
  },
);

test('MCP still indexes direct JSX children across formatting newlines', async () => {
  const code = '<p><span>A</span>\r\n  \t<span>B</span>\n</p>';
  const f = await pinnedJsx('<span>', code);
  expect(
    (await f.propose({ operation: 'move', parent: f.at('<p>'), index: 2 })).isError,
  ).toBeFalsy();
  expect((await f.ui({ action: 'apply', batchId: f.batchId })).status).toBe(200);
  expect(f.read()).toBe('<p>\r\n  \t<span>B</span>\n<span>A</span></p>');
});

test('keeps short diagnostics and sends exact JSX custom property whitespace to MCP', async () => {
  const f = fixture();
  const long = 'x'.repeat(161);
  const code = `const view = <p style={{background:'${long}',background:'red',padding:'${long}',padding:12,'--label':'visible','--label':' '}}/>`;
  fs.writeFileSync(f.filename, code);
  const [{ file, line, column, digest, issues }] = f.store.scanInlineStyles().items;
  expect(issues).toEqual([
    { kind: 'color', property: 'background', value: 'red' },
    { kind: 'spacing', property: 'padding', value: '12' },
    { kind: 'repeated', property: '--label', values: ['visible', ' '] },
  ]);
  const { batchId } = f.store.submitInlineStyles(
    'feeab37a-d2f0-4a1a-a0ff-a4dcd3cf7ad0',
    [{ file, line, column, digest, issue: 2 }],
    { url: '/', viewportWidth: 390, viewportHeight: 844 },
  );
  const { annotations } = (await f.tool('get_annotation_batch', { batchId })).result
    .structuredContent;
  expect(annotations[0].text).toContain('["visible"," "]');
  expect(annotations[0].text).not.toContain(long);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(code);
});

test('all tools describe their structured results and keep image content separate', async () => {
  const previewReads = new PreviewReads();
  const f = fixture({ direct: new DirectToken(), previewReads });
  const { tools } = (await f.rpc('tools/list')).result;
  expect(tools).toContainEqual(expect.objectContaining({ name: 'apply_permitted_token' }));
  for (const tool of tools) {
    expect(tool.outputSchema, tool.name).toMatchObject({
      type: 'object',
      required: expect.any(Array),
    });
    expect(tool.outputSchema.required.length).toBeGreaterThan(0);
  }
  const { structuredContent, content } = (await f.tool('get_editor_context', {})).result;
  expect(JSON.parse(content[0].text)).toEqual(structuredContent);
  const revision = 'f7209c07-8daf-43b5-a895-59a629631bca';
  const info = { revision, viewport: { width: 390, height: 844 }, capturedAt: 123 };
  previewReads.read = async () => ({ ...info, image: '/9j/' });
  const shot = (await f.tool('capture_screenshot', { revision })).result;
  expect(shot.structuredContent).toEqual(info);
  expect(shot.content[1]).toMatchObject({ type: 'image', mimeType: 'image/jpeg' });
  previewReads.read = async () => ({ revision });
  expect((await f.tool('get_selection', {})).result.isError).toBe(true);
});

test('MCP resources bound project metadata and require live sharing on every preview read', async () => {
  const previewReads = new PreviewReads();
  const f = fixture({ previewReads });
  fs.writeFileSync(
    path.join(path.dirname(f.filename), 'package.json'),
    JSON.stringify({
      dependencies: { react: 'secret', private: 'hidden' },
      scripts: { dev: 'private' },
    }),
  );
  const read = (name: string) => f.rpc('resources/read', { uri: 'tenaoshi://' + name });
  const list = async () =>
    (await f.rpc('resources/list')).result.resources.map((r: { uri: string }) => r.uri).sort();
  const standard = ['tenaoshi://annotations', 'tenaoshi://project'];
  expect(await list()).toEqual(standard);
  const project = (await read('project')).result.contents[0].text;
  expect(JSON.parse(project).detectedPackages).toEqual(['react']);
  expect(project).not.toMatch(/secret|private|hidden/);
  await f.ui({ action: 'create', text: 'draft only', anchor: pin });
  expect(JSON.parse((await read('annotations')).result.contents[0].text).batches).toEqual([]);
  for (const kind of ['selection', 'layers']) expect((await read(kind)).error).toBeDefined();
  type Client = Parameters<typeof previewReads.receive>[0];
  const editor = {
    send(value: string) {
      const { requestId, kind } = JSON.parse(value);
      previewReads.receive(editor, { type: 'preview-answer', requestId, value: { kind } });
    },
  } as Client;
  const share = { type: 'preview-sharing', enabled: true };
  previewReads.receive(editor, share);
  expect(await list()).toEqual([...standard, 'tenaoshi://selection', 'tenaoshi://layers'].sort());
  expect(JSON.parse((await read('selection')).result.contents[0].text)).toEqual({
    kind: 'context',
  });
  expect(JSON.parse((await read('layers')).result.contents[0].text)).toEqual({ kind: 'tree' });
  previewReads.disconnect(editor);
  expect(await list()).toEqual(standard);
  for (const kind of ['selection', 'layers']) expect((await read(kind)).error).toBeDefined();
  previewReads.receive(editor, share);
  previewReads.receive({} as Client, share);
  expect(await list()).toEqual(standard);
  for (const kind of ['selection', 'layers']) expect((await read(kind)).error).toBeDefined();
  expect((await read('unknown')).error).toBeDefined();
});

test('retrieving prompts validates batch IDs and never starts submitted requests', async () => {
  const f = fixture();
  const note = await (await f.ui({ action: 'create', text: 'private note', anchor: pin })).json();
  const { batchId } = await (await f.ui({ action: 'submit', ids: [note.annotation.id] })).json();
  const list = await f.rpc('prompts/list');
  expect(list.result.prompts.map((p: { name: string }) => p.name).sort()).toEqual([
    'compare_styles',
    'fix_annotations',
    'inspect_selection',
    'organize_design_system',
    'review_changes',
  ]);
  const get = (name: string, args: Record<string, string> = {}) =>
    f.rpc('prompts/get', { name, arguments: args });
  for (const name of ['compare_styles', 'inspect_selection']) {
    const response = await get(name);
    expect(response.result.messages[0].content.text).toContain('get_editor_context');
  }
  for (const name of ['fix_annotations', 'review_changes']) {
    expect((await get(name)).error).toBeDefined();
    expect((await get(name, { batchId: 'invalid' })).error).toBeDefined();
    const response = await get(name, { batchId });
    const text = response.result.messages[0].content.text;
    expect(text).toContain(batchId);
    expect(text).toContain(
      name === 'fix_annotations' ? 'begin_annotation_batch' : 'get_annotation_batch',
    );
    if (name === 'review_changes') {
      expect(text).toMatch(/queued or running.*report progress and wait/);
      expect(text).toMatch(
        /Only when all annotations have finished.*hasProposal=true.*other than applied.*Review changes/,
      );
      expect(text).toContain('Before/After only for supported diffs');
      expect(text).toContain('no proposal is ready');
    }
    expect(text).not.toContain('private note');
  }
  expect(f.store.getBatch(batchId).annotations[0].status).toBe('queued');
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(source);
});

test('MCP search filters before limiting and exposes only reusable metadata', async () => {
  const f = fixture();
  const root = path.dirname(f.filename);
  const code = [
    'export function Other(){ return <section/> }',
    'export const Card=()=> <main>PRIVATE_MARKER</main>;',
    'function CardLocal(){ return <aside/> }',
    'const Button=()=> <button/>;',
    'export {Button as SubmitCard};',
    'export default Card;',
  ].join('\n');
  fs.writeFileSync(f.filename, code);
  const css = ':root{--other:0; --accent:#ABCDEF; --accent-alt:#ABCDEF;} .private{color:red}';
  fs.writeFileSync(path.join(root, 'app.css'), css);
  const search = async (name: string, query: string, limit = 20) => {
    const reply = await f.tool(name, { query, limit });
    expect(reply.result.isError).not.toBe(true);
    expect(JSON.stringify(reply.result)).not.toContain(root);
    expect(JSON.stringify(reply.result)).not.toMatch(/PRIVATE_MARKER|\.private|<main>/);
    return reply.result.structuredContent;
  };
  for (const name of ['search_design_tokens', 'search_components']) {
    expect(await search(name, 'missing')).toMatchObject({ items: [], truncated: false });
    expect((await f.tool(name, { query: 'x', limit: 51 })).result.isError).toBe(true);
    const response = await f.request(mcpPath, {
      method: 'POST',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: { query: 'a' } },
      }),
    });
    expect(response.status).toBe(401);
  }
  expect(await search('search_design_tokens', '#abcdef', 1)).toMatchObject({
    truncated: true,
    items: [{ name: '--accent', value: '#ABCDEF', scope: ':root', file: 'app.css', line: 1 }],
  });
  expect((await search('search_design_tokens', 'ACCENT')).items).toHaveLength(2);
  expect(await search('search_components', 'cArD', 3)).toMatchObject({
    truncated: true,
    items: [
      { name: 'Card', line: 2, file: 'App.tsx', exportType: 'named', exportName: 'Card' },
      { name: 'Card', line: 2, file: 'App.tsx', exportType: 'default' },
      { name: 'CardLocal', exportType: 'local' },
    ],
  });
  expect(await search('search_components', 'submit')).toMatchObject({
    truncated: false,
    items: [{ name: 'Button', exportType: 'named', exportName: 'SubmitCard' }],
  });
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(code);
  expect(fs.readFileSync(path.join(root, 'app.css'), 'utf8')).toBe(css);
  expect(f.store.list()).toEqual([]);
});

test('component search preserves aliases and resolves React memo bindings', async () => {
  const f = fixture();
  fs.writeFileSync(
    f.filename,
    [
      "import React, {memo as wrap} from 'react';",
      'export function Card(){ return <aside/> }',
      'export {Card as PrimaryPanel, Card as SecondaryPanel};',
      'export default Card;',
      'function InspectorView(){ return <section/> }',
      'export const Inspector = wrap(InspectorView);',
      'export const Inline = React.memo(()=> <span/>);',
      'function memo(value){return value}',
      'export const Unrelated = memo(()=> <p/>);',
    ].join('\n'),
  );
  const search = async (query: string) =>
    (await f.tool('search_components', { query })).result.structuredContent.items;
  for (const exportName of ['PrimaryPanel', 'SecondaryPanel', 'default']) {
    expect(await search(exportName)).toMatchObject([
      {
        name: 'Card',
        exportName,
        line: 2,
        exportType: exportName === 'default' ? 'default' : 'named',
      },
    ]);
  }
  expect(await search('Inspector')).toContainEqual(
    expect.objectContaining({
      name: 'Inspector',
      exportName: 'Inspector',
      line: 6,
      exportType: 'named',
    }),
  );
  expect(await search('Inline')).toMatchObject([{ name: 'Inline', exportName: 'Inline', line: 7 }]);
  expect(await search('Unrelated')).toEqual([]);
});

test('limited MCP searches keep the full palette catalog warm', async () => {
  const f = fixture();
  for (let i = 0; i < 4; i++) {
    fs.writeFileSync(path.join(path.dirname(f.filename), `Card${i}.tsx`), source);
  }
  const scan = vi.spyOn(registry, 'scanJsxSource');
  disposals.push(() => scan.mockRestore());
  const catalog = () => f.ui({ action: 'command-palette-catalog' });
  expect((await catalog()).status).toBe(200);
  expect(scan).toHaveBeenCalledTimes(5);
  scan.mockClear();
  const limited = await f.tool('search_components', { query: 'Header', limit: 1 });
  expect(limited.result.structuredContent.truncated).toBe(true);
  expect((await catalog()).status).toBe(200);
  expect(scan).not.toHaveBeenCalled();

  const root = path.dirname(f.filename);
  for (const file of fs.readdirSync(root).filter((name) => name.endsWith('.tsx'))) {
    fs.writeFileSync(path.join(root, file), source.replace('Header', 'Banner'));
  }
  const search = async () =>
    (await f.tool('search_components', { query: 'Banner', limit: 1 })).result.structuredContent;
  expect(await search()).toMatchObject({ truncated: true, items: [{ name: 'Banner' }] });
  expect(scan).toHaveBeenCalledTimes(2);
  scan.mockClear();
  expect(await search()).toMatchObject({ truncated: true, items: [{ name: 'Banner' }] });
  expect(scan).not.toHaveBeenCalled();
  expect((await catalog()).status).toBe(200);
  expect(scan).toHaveBeenCalledTimes(3);
});

test('component search refreshes equal-size external edits and removed files', async () => {
  const f = fixture();
  const search = async (query: string) =>
    (await f.tool('search_components', { query })).result.structuredContent.items;
  const code = 'export function Card(){ return <aside/> }';
  fs.writeFileSync(f.filename, code);
  const timestamp = new Date('2025-01-01T00:00:00Z');
  fs.utimesSync(f.filename, timestamp, timestamp);
  const { mtimeMs, size } = fs.statSync(f.filename);
  expect(await search('Card')).toHaveLength(1);
  expect(await search('ard')).toHaveLength(1);
  fs.writeFileSync(f.filename, code.replace('Card', 'Tile'));
  fs.utimesSync(f.filename, timestamp, timestamp);
  expect(fs.statSync(f.filename)).toMatchObject({ mtimeMs, size });
  expect(await search('Card')).toEqual([]);
  expect(await search('Tile')).toHaveLength(1);
  fs.unlinkSync(f.filename);
  expect(await search('Tile')).toEqual([]);
});

test('responsive diagnostics reject duplicate, fractional and out-of-range widths before loading frames', async () => {
  const f = fixture();
  for (const widths of [
    [240],
    [240, 240],
    [240, 320.5],
    [239, 400],
    [400, 4097],
    [300, 400, 500, 600, 700],
  ]) {
    const result = await f.tool('diagnose_responsive', {
      widths,
      revision: 'c54aed02-0f03-4dc4-b8dc-86074934d887',
    });
    expect(result.result.isError).toBe(true);
    expect(result.result.content[0].text).toMatch(/validation/i);
  }
});

test('asks for CSS scope once per proposal without authorizing writes', async () => {
  const f = fixture();
  const code = `import './app.css';
export const App=()=> <>
<button className="action">Save</button>
<button className="action">Delete</button>
<button className="action">Submit</button>
</>`;
  fs.writeFileSync(f.filename, code);
  const styleFile = path.join(path.dirname(f.filename), 'app.css');
  const css = '.action { color:red }';
  fs.writeFileSync(styleFile, css);
  const ids = ['Save', 'Delete', 'Submit'].map(
    (label, i) =>
      f.store.create(
        'Restyle ' + label,
        { ...pin, label, source: 'App.tsx:' + (i + 3) + ':1' },
        contentDigest(code),
      ).id,
  );
  const { batchId } = f.store.submit(ids);
  await f.tool('begin_annotation_batch', { batchId });
  const [annotationId] = ids;
  const args = { batchId, annotationId, file: 'app.css', selector: '.action', media: null };
  const before = f.store.getBatch(batchId);
  const name = 'confirm_edit_scope';
  const observed = (check: string, token = mcpToken) =>
    f.request(mcpPath + '/elicitation?check=' + check, {
      headers: { Authorization: 'Bearer ' + token },
    });
  const call = (
    extra: Record<string, unknown> = {},
    capabilities: Record<string, unknown> = { elicitation: { form: {} } },
  ) =>
    f.rpc(
      'tools/call',
      {
        name,
        arguments: args,
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientCapabilities': capabilities,
        },
        ...extra,
      },
      { 'Mcp-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/call', 'Mcp-Name': name },
    );
  const fallback = (await f.tool(name, args)).result.structuredContent;
  expect(fallback).toMatchObject({
    status: 'manual',
    scope: null,
  });
  expect((await observed(fallback.elicitationCheck, editorToken)).status).toBe(401);
  const fallbackStatus = await observed(fallback.elicitationCheck);
  expect(fallbackStatus.headers.get('cache-control')).toBe('no-store');
  expect(await fallbackStatus.json()).toEqual({ status: 'manual' });
  expect((await call({}, {})).result.structuredContent.status).toBe('manual');
  const ask = async () => {
    const { result } = await call();
    expect(result).toMatchObject({
      resultType: 'input_required',
      inputRequests: {
        choice: {
          method: 'elicitation/create',
          params: { message: expect.stringContaining('.action') },
        },
      },
    });
    expect((await observed(result.requestState)).status).toBe(404);
    return result.requestState;
  };
  for (const choice of [
    { action: 'accept', content: { scope: 'selected' } },
    { action: 'accept', content: { scope: 'shared' } },
  ]) {
    const reply = { requestState: await ask(), inputResponses: { choice } };
    const accepted = (await call(reply)).result.structuredContent;
    expect(accepted).toMatchObject({
      status: choice.action,
      scope: choice.content?.scope ?? null,
    });
    expect(await (await observed(accepted.elicitationCheck)).json()).toEqual({ status: 'accept' });
    expect((await call(reply)).result.isError).toBe(true);
  }
  expect(
    (
      await call({
        requestState: await ask(),
        inputResponses: { choice: { action: 'accept', content: { scope: 'invalid' } } },
      })
    ).result.isError,
  ).toBe(true);
  expect(f.store.getBatch(batchId)).toEqual(before);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(code);
  expect(fs.readFileSync(styleFile, 'utf8')).toBe(css);
  const requestState = await ask();
  fs.writeFileSync(styleFile, css + '\n');
  expect(
    (
      await call({
        requestState,
        inputResponses: { choice: { action: 'accept', content: { scope: 'shared' } } },
      })
    ).result.isError,
  ).toBe(true);

  fs.writeFileSync(styleFile, css);
  for (const [index, action] of ['decline', 'cancel'].entries()) {
    const target = { ...args, annotationId: ids[index] };
    const label = ['Save', 'Delete'][index];
    const manual = (await f.tool(name, target)).result.structuredContent;
    const initial = (await call({ arguments: target })).result;
    for (const message of [manual.message, initial.inputRequests.choice.params.message]) {
      expect(message).toContain('"label":"' + label + '"');
      expect(message).toContain('Restyle ' + label);
    }
    const reply = {
      arguments: target,
      requestState: initial.requestState,
      inputResponses: { choice: { action } },
    };
    const declined = (await call(reply)).result.structuredContent;
    expect(declined).toMatchObject({
      status: action,
      scope: null,
    });
    expect(await (await observed(declined.elicitationCheck)).json()).toEqual({ status: action });
    expect((await call(reply)).result.isError).toBe(true);
    const batch = f.store.getBatch(batchId);
    expect(batch.annotations[index]).toMatchObject({
      status: 'needs_review',
      hasProposal: false,
      message: expect.stringContaining(index ? 'cancelled' : 'declined'),
    });
    expect(batch.annotations[index + 1].status).toBe('running');
  }
  const reported = await f.tool('report_annotation_results', {
    batchId,
    results: [{ id: ids[2], status: 'done', message: 'Ready' }],
    changes: [
      {
        annotationId: ids[2],
        file: 'app.css',
        expectedDigest: contentDigest(css),
        content: '.action { color:blue }',
      },
    ],
  });
  expect(reported.result.isError).not.toBe(true);
  expect(await f.store.reviewGroups(batchId)).toHaveLength(1);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(code);
  expect(fs.readFileSync(styleFile, 'utf8')).toBe(css);
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600000);
  try {
    expect((await observed(fallback.elicitationCheck)).status).toBe(404);
  } finally {
    now.mockRestore();
  }
});

test.each(['decline', 'cancel'])('chat fallback can report %s without a change', async (action) => {
  const f = fixture();
  const code = `import './app.css';
export const App = () => <>
<button className="action">Save</button><button className="action">Delete</button>
</>;
`;
  const css = '.action { color:red }';
  const styleFile = path.join(path.dirname(f.filename), 'app.css');
  fs.writeFileSync(f.filename, code);
  fs.writeFileSync(styleFile, css);
  const note = f.store.create(
    'Restyle the Save button',
    { ...pin, source: 'App.tsx:3:1' },
    contentDigest(code),
  );
  const { batchId } = f.store.submit([note.id]);
  const fallback = await f.tool('confirm_edit_scope', {
    batchId,
    annotationId: note.id,
    file: 'app.css',
    selector: '.action',
    media: null,
  });
  expect(fallback.result.structuredContent).toMatchObject({
    status: 'manual',
    message: expect.stringContaining('Ask the user in chat and wait'),
  });
  expect(f.store.getBatch(batchId).annotations[0].status).toBe('queued');
  const report = await f.tool('report_annotation_results', {
    batchId,
    results: [{ id: note.id, status: 'needs_review', message: 'User chose to ' + action }],
  });
  expect(report.result.structuredContent.annotations[0]).toMatchObject({
    status: 'needs_review',
    hasProposal: false,
  });
  expect(report.result.structuredContent.proposedFiles).toEqual([]);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(code);
  expect(fs.readFileSync(styleFile, 'utf8')).toBe(css);
});

test('only reports connection state, pending results and last tool use to the editor', async () => {
  const previewReads = new PreviewReads();
  const f = fixture({ previewReads });
  const get = (token: string) =>
    f.request(uiPath, { headers: { Authorization: 'Bearer ' + token } });
  const activity = async () => (await (await get(editorToken)).json()).activity;
  const idle = { configured: true, advice: 0, adviceAt: null, proposal: false };
  expect((await get(mcpToken)).status).toBe(401);
  await f.rpc('tools/list');
  expect(
    (
      await f.request(mcpPath, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          method: 'tools/call',
          id: 1,
          params: { name: 'list_annotation_batches', arguments: {} },
        }),
      })
    ).status,
  ).toBe(401);
  expect(await activity()).toEqual({ sharing: 'off', lastToolAt: null, ...idle });
  await f.tool('search_design_tokens', { query: 'sensitive input' });
  const snapshot = await activity();
  expect(snapshot).toEqual({ sharing: 'off', lastToolAt: expect.any(Number), ...idle });
  type Client = Parameters<typeof previewReads.receive>[0];
  const a = {} as Client,
    b = {} as Client;
  const msg = { type: 'preview-sharing', enabled: true };
  previewReads.receive(a, msg);
  expect(await activity()).toEqual({ ...snapshot, sharing: 'shared' });
  previewReads.receive(b, msg);
  expect(await activity()).toEqual({ ...snapshot, sharing: 'multiple' });
  previewReads.disconnect(a);
  previewReads.disconnect(b);
  expect(await activity()).toEqual(snapshot);
  f.restart();
  expect(await activity()).toEqual({ sharing: 'off', lastToolAt: null, ...idle });
});

test('token proposals stay separate until editor save and reject stale or invalid writes', async () => {
  const f = fixture();
  const css = path.join(path.dirname(f.filename), 'theme.css');
  const original = ':root{--brand:red}.a{gap:8px}';
  fs.writeFileSync(css, original);
  const read = async () =>
    (await f.tool('analyze_design_tokens', { limit: 1 })).result.structuredContent;
  const before = await read();
  expect(before.entries).toHaveLength(1);
  for (const name of ['audit_design_system', 'list_design_components', 'suggest_design_tokens']) {
    const result = (
      await f.tool(name, name === 'suggest_design_tokens' ? { brand: '#333333' } : {})
    ).result;
    expect(result.isError).not.toBe(true);
    if (name === 'suggest_design_tokens') expect(result.structuredContent.tokens).toHaveLength(8);
  }
  expect(await read()).toEqual(before);
  expect(before.total).toBeGreaterThan(1);
  const tokens = [{ id: 'a', name: '--brand', level: 'primitive', light: 'color:#ff0000' }];
  const proposal = await f.tool('propose_design_tokens', { revision: before.revision, tokens });
  expect(proposal.result.isError).not.toBe(true);
  f.restart();
  const pending = await read();
  expect(pending).toMatchObject({ pending: true, draft: [] });
  expect(
    (await f.tool('propose_design_tokens', { revision: pending.revision, tokens })).result.isError,
  ).toBe(true);
  const save = { action: 'save-token-draft', tokens, revision: pending.revision };
  expect((await f.ui({ ...save, revision: before.revision })).status).toBe(409);
  expect((await f.ui(save, mcpToken)).status).toBe(401);
  expect((await f.ui(save)).status).toBe(200);
  const saved = await read();
  expect(saved).toMatchObject({ pending: false, draft: tokens });
  expect((await f.ui({ action: 'component-catalog' }, mcpToken)).status).toBe(401);
  expect((await f.ui({ action: 'component-catalog', file: 'other.tsx' })).status).toBe(400);
  const dashboard = { action: 'token-dashboard' };
  expect((await f.ui(dashboard, mcpToken)).status).toBe(401);
  const record = { ...dashboard, recordHistory: true };
  expect((await f.ui(record, mcpToken)).status).toBe(401);
  expect((await f.ui({ ...record, history: [] })).status).toBe(400);
  expect(await (await f.ui(dashboard)).json()).toMatchObject({ history: [] });
  expect(await (await f.ui(record)).json()).toMatchObject({
    history: [{ tokens: 1, findings: 1 }],
  });
  expect((await f.ui({ ...dashboard, tokens })).status).toBe(400);
  expect(await (await f.ui(dashboard)).json()).toMatchObject({
    organizer: { revision: saved.revision },
    summary: { audit: { findings: 1 } },
  });
  const audit = await (await f.ui({ action: 'audit-tokens', revision: saved.revision })).json();
  const extract = {
    action: 'extract-candidate',
    revision: saved.revision,
    snapshot: audit.snapshot,
    group: 0,
    indices: [0, 1],
    name: 'ActionButton',
  };
  expect((await f.ui(extract, mcpToken)).status).toBe(401);
  expect((await f.ui({ ...extract, file: 'Other.tsx' })).status).toBe(400);
  expect((await f.ui({ ...extract, name: 'bad name' })).status).toBe(400);
  expect((await f.ui(extract)).status).toBe(409);
  const output = { action: 'export-tokens', format: 'css', revision: saved.revision };
  for (const format of ['vue-package', 'svelte-package', 'public-site']) {
    const request = { ...output, format };
    expect((await f.ui(request, mcpToken)).status).toBe(401);
    expect((await f.ui({ ...request, revision: before.revision })).status).toBe(409);
    expect((await f.ui({ ...request, components: ['../Bad'] })).status).toBe(400);
    if (format === 'public-site') {
      expect((await f.ui({ ...request, components: [] })).status).toBe(400);
      expect(
        (await (await f.ui(request)).json()).files.map((f: { name: string }) => f.name),
      ).toEqual(['index.html', 'tokens.css']);
    } else
      expect(await (await f.ui({ ...request, components: [] })).json()).toMatchObject({
        files: [],
        review: { eligible: [] },
      });
  }
  const react = { ...output, format: 'react-package', components: [] };
  expect((await f.ui(react, mcpToken)).status).toBe(401);
  expect((await f.ui({ ...output, components: [] })).status).toBe(400);
  expect((await f.ui({ ...react, components: ['../Other'] })).status).toBe(400);
  expect((await f.ui({ ...react, revision: before.revision })).status).toBe(409);
  expect(await (await f.ui(react)).json()).toMatchObject({
    files: [],
    review: { eligible: [], omitted: expect.any(Array) },
  });
  const distribution = { ...output, format: 'package' };
  expect((await f.ui(distribution, mcpToken)).status).toBe(401);
  expect((await f.ui({ ...distribution, revision: before.revision })).status).toBe(409);
  expect((await (await f.ui(distribution)).json()).files).toContainEqual({
    name: 'index.js',
    content: expect.stringContaining('--brand'),
  });
  const library = { ...output, format: 'library' };
  expect((await f.ui(library, mcpToken)).status).toBe(401);
  expect((await f.ui({ ...library, revision: before.revision })).status).toBe(409);
  const generated = await (await f.ui(library)).json();
  expect(generated.files).toContainEqual({
    name: 'tokens.css',
    content: expect.stringContaining('--brand'),
  });
  const scan = { action: 'scan-token-migration', revision: saved.revision };
  expect((await f.ui(scan, mcpToken)).status).toBe(401);
  const { snapshot } = await (await f.ui(scan)).json();
  const migrate = {
    action: 'migrate-draft',
    revision: saved.revision,
    snapshot,
    choices: [[0, 0]],
    destination: 'theme.css',
  };
  expect((await f.ui(migrate, mcpToken)).status).toBe(401);
  expect((await f.ui({ ...migrate, content: 'untrusted' })).status).toBe(400);
  expect((await f.ui(migrate)).status).toBe(409);
  expect((await f.ui(output, mcpToken)).status).toBe(401);
  expect((await f.ui({ ...output, tokens })).status).toBe(400);
  expect((await f.ui({ ...output, format: 'invalid' })).status).toBe(400);
  expect(await (await f.ui(output)).json()).toMatchObject({
    files: [{ name: 'tokens.css', content: expect.stringContaining('--brand: #ff0000') }],
  });
  expect(fs.readFileSync(css, 'utf8')).toBe(original);
  fs.writeFileSync(css, '.a{gap:12px}');
  expect((await f.ui({ ...save, revision: saved.revision })).status).toBe(409);
  const changed = await read();
  expect((await f.ui(output)).status).toBe(409);
  const recovered = await f.ui({ ...output, revision: changed.revision });
  expect(recovered.status).toBe(200);
  expect(await recovered.json()).toMatchObject({
    files: [{ name: 'tokens.css', content: expect.stringContaining('--brand: #ff0000') }],
  });
  // Recovery is for the saved value only. A new selection needs an existing scan key.
  expect((await f.ui({ ...save, revision: changed.revision })).status).toBe(409);
  expect((await read()).draft).toEqual([{ ...tokens[0], light: 'custom:color:#ff0000' }]);
});

test('component adoption reports comparable uses and limits MCP output to counts', async () => {
  const f = fixture();
  fs.writeFileSync(
    f.filename,
    `
 export function Badge(){return <span className="badge">New</span>}
 export function App(){return <><Badge/><span className="badge">Old</span></>}
 `,
  );
  const read = async () => (await f.tool('list_design_components', {})).result.structuredContent;
  const result = await read();
  expect(result.components).toContainEqual(
    expect.objectContaining({
      name: 'Badge',
      adoption: { uses: 1, candidates: 1, percent: 50, limited: false },
    }),
  );
  const ui = await (await f.ui({ action: 'component-catalog' })).json();
  expect(ui.components).toContainEqual(
    expect.objectContaining({
      name: 'Badge',
      adoption: expect.objectContaining({
        candidates: [expect.objectContaining({ file: 'App.tsx', line: 3 })],
      }),
    }),
  );
  fs.writeFileSync(path.join(path.dirname(f.filename), 'Large.tsx'), ' '.repeat(512 * 1024 + 1));
  expect((await read()).components).toContainEqual(
    expect.objectContaining({
      name: 'Badge',
      adoption: expect.objectContaining({ percent: null, limited: true }),
    }),
  );
});

test('CSS writeback requires the editor, current draft and exact reviewed sources', async () => {
  const f = fixture();
  const css = path.join(path.dirname(f.filename), 'theme.css');
  const original = ':root{--brand:red}';
  fs.writeFileSync(css, original);
  const page = path.join(path.dirname(f.filename), 'page.css');
  fs.writeFileSync(page, '.button{color:var(--brand)}');
  const current = await (await f.ui({ action: 'organize-tokens' })).json();
  const tokens = [{ id: 'a', name: '--brand', level: 'primitive', light: 'color:#ff0000' }];
  const { revision } = await (
    await f.ui({ action: 'save-token-draft', revision: current.revision, tokens })
  ).json();
  const command = {
    action: 'writeback-tokens',
    revision,
    operation: { action: 'rename', source: 'a', name: '--accent' },
  };
  expect((await f.ui(command, mcpToken)).status).toBe(401);
  const preview = await (await f.ui(command)).json();
  expect(preview).toMatchObject({ definitions: 1, references: 1 });
  expect(preview.files).toHaveLength(2);
  expect(fs.readFileSync(css, 'utf8')).toBe(original);
  const apply = { ...command, review: preview.review };
  fs.appendFileSync(page, '/*changed*/');
  expect((await f.ui(apply)).ok).toBe(false);
  expect(fs.readFileSync(css, 'utf8')).toBe(original);
  fs.writeFileSync(page, '.button{color:var(--brand)}');
  expect((await f.ui({ ...apply, operation: { ...command.operation, name: '--other' } })).ok).toBe(
    false,
  );
  expect(await (await f.ui(apply)).json()).toMatchObject({
    applied: true,
    draft: { tokens: [{ name: '--accent' }] },
    organizer: { draft: tokens },
  });
  expect(fs.readFileSync(css, 'utf8')).toBe(':root{--accent:red}');
  expect(fs.readFileSync(page, 'utf8')).toBe('.button{color:var(--accent)}');
  expect((await f.ui(apply)).ok).toBe(false);
});

test('migration reviews bind the selected site, wrapper and current source before writing', async () => {
  const f = fixture();
  const module = path.join(path.dirname(f.filename), 'Badge.tsx');
  const wrapper = 'export function Badge(props){return <span className="badge" {...props} />}';
  const app =
    'export function App(){return <><span className="badge">First</span><span className="badge">Second</span></>}';
  fs.writeFileSync(module, wrapper);
  fs.writeFileSync(f.filename, app);
  const catalog = await (await f.ui({ action: 'component-catalog' })).json();
  const badge = catalog.components.find((doc: { name: string }) => doc.name === 'Badge');
  const [first, second] = badge.adoption.candidates;
  const selection = { file: 'Badge.tsx', name: 'Badge', sites: [first] };
  const command = { action: 'migrate-component', snapshot: catalog.snapshot, selection };
  expect((await f.ui(command, mcpToken)).status).toBe(401);
  const preview = await (await f.ui(command)).json();
  expect(preview).toMatchObject({ replacements: 1, files: [{ file: 'App.tsx' }] });
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(app);
  const apply = { ...command, review: preview.review };
  expect((await f.ui({ ...apply, selection: { ...selection, sites: [second] } })).ok).toBe(false);
  fs.writeFileSync(module, wrapper + ' ');
  expect((await f.ui(apply)).ok).toBe(false);
  fs.writeFileSync(module, wrapper);
  const sibling = module.slice(0, -1);
  fs.writeFileSync(sibling, 'export const Badge=1');
  expect((await f.ui(apply)).ok).toBe(false);
  fs.unlinkSync(sibling);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(app);
  expect((await f.ui(apply)).ok).toBe(true);
  expect(fs.readFileSync(f.filename, 'utf8')).toContain(
    '<Badge>First</Badge><span className="badge">Second</span>',
  );
  expect((await f.ui(apply)).ok).toBe(false);
});

test('MCP reads release and brand differences without writing snapshots or exposing policy bodies', async () => {
  const f = fixture();
  const list = async () => (await f.tool('list_design_versions', {})).result.structuredContent;
  expect(await list()).toMatchObject({ versions: [], brands: ['Default'] });
  const token = { id: 'base', name: '--base', level: 'primitive', light: 'custom:color:#123456' };
  const brands = {
    active: 'Main',
    others: [{ name: 'Blue', tokens: [{ ...token, light: 'custom:color:#0000ff' }], policy: null }],
  };
  const policy = { naming: 'kebab-case', deprecated: {}, exceptions: [] };
  for (const previous of [null, '1.0.0']) {
    const tokens = previous
      ? [token]
      : [
          token,
          ...Array.from({ length: 26 }, (_, i) => ({
            ...token,
            id: 'a' + i,
            name: '--extra-' + i,
          })),
        ];
    const save = await f.ui({
      action: 'save-token-draft',
      tokens,
      brands,
      policy: previous ? policy : null,
      revision: (await list()).revision,
    });
    expect(save.status).toBe(200);
    const snapshot = await f.ui({
      action: 'save-token-version',
      version: previous ? '2.0.0' : '1.0.0',
      previous,
      revision: (await list()).revision,
    });
    expect(snapshot.status).toBe(200);
  }
  f.restart();
  const before = await list();
  expect(before).toMatchObject({
    brands: ['Main', 'Blue'],
    versions: [
      { version: '2.0.0', tokens: 1 },
      { version: '1.0.0', tokens: 27 },
    ],
  });
  const pair = { from: '1.0.0', to: '2.0.0' };
  const first = (await f.tool('compare_design_versions', pair)).result.structuredContent;
  expect(first).toMatchObject({ total: 27, breaking: 26 });
  expect(first.changes).toHaveLength(25);
  const last = (await f.tool('compare_design_versions', { ...pair, offset: 25 })).result;
  expect(last.structuredContent.changes).toMatchObject([
    { breaking: true },
    { kind: 'policy', fields: [{ field: 'policy' }] },
  ]);
  expect(JSON.stringify(last)).not.toContain('kebab-case');
  const comparison = (await f.tool('compare_design_brands', { from: 'Main', to: 'Blue' })).result
    .structuredContent;
  expect(comparison).toMatchObject({
    revision: before.revision,
    policyChanged: true,
    summary: { changed: 1 },
    tokens: [{ name: '--base', status: 'changed' }],
  });
  expect((await f.tool('compare_design_versions', { ...pair, to: 'missing' })).result.isError).toBe(
    true,
  );
  expect((await f.tool('compare_design_brands', { from: 'Main', to: 'Main' })).result.isError).toBe(
    true,
  );
  expect((await f.tool('list_design_versions', { offset: -1 })).result.isError).toBe(true);
  expect(await list()).toEqual(before);
});

test('component consolidation requires a current editor review of both definitions and the name', async () => {
  const f = fixture();
  const code =
    'function First(){return <i/>} function Second(){return <i/>} export function App(){return <><First/><Second/></>}';
  fs.writeFileSync(f.filename, code);
  const { snapshot } = await (await f.ui({ action: 'component-catalog' })).json();
  const selection = { file: 'App.tsx', left: 'First', right: 'Second', name: 'Shared' };
  const command = { action: 'consolidate-components', snapshot, selection };
  expect((await f.ui(command, mcpToken)).status).toBe(401);
  const preview = await (await f.ui(command)).json();
  expect(preview).toMatchObject({ replacements: 2, files: [{ file: 'App.tsx' }] });
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(code);
  const apply = { ...command, review: preview.review };
  expect((await f.ui({ ...apply, selection: { ...selection, name: 'Other' } })).ok).toBe(false);
  fs.writeFileSync(f.filename, code + ' ');
  expect((await f.ui(apply)).ok).toBe(false);
  fs.writeFileSync(f.filename, code);
  expect((await f.ui(apply)).ok).toBe(true);
  expect(fs.readFileSync(f.filename, 'utf8')).toContain('<Shared/><Shared/>');
  expect((await f.ui(apply)).ok).toBe(false);
});

test('reviewed cross-file consolidation rechecks both sibling paths and all importing files', async () => {
  const f = fixture();
  const dir = path.dirname(f.filename);
  const original = 'import { Old } from "./Old"; export const Page=()=> <Old/>';
  const old = 'export function Old(){return <i/>}';
  fs.writeFileSync(f.filename, original);
  fs.writeFileSync(path.join(dir, 'Old.tsx'), old);
  fs.writeFileSync(path.join(dir, 'New.tsx'), 'export function New(){return <i/>}');
  const { snapshot } = await (await f.ui({ action: 'component-catalog' })).json();
  const selection = { file: 'New.tsx', left: 'New', right: 'Old', rightFile: 'Old.tsx' };
  const command = { action: 'consolidate-exports', snapshot, selection };
  expect((await f.ui(command, mcpToken)).status).toBe(401);
  const preview = await (await f.ui(command)).json();
  expect(preview.replacements).toBe(1);
  expect(preview.files).toHaveLength(2);
  const apply = { ...command, review: preview.review };
  for (const file of ['New.ts', 'Old.js']) {
    fs.writeFileSync(path.join(dir, file), 'export const x=0');
    expect((await f.ui(apply)).ok).toBe(false);
    fs.unlinkSync(path.join(dir, file));
  }
  fs.writeFileSync(f.filename, original + ' ');
  expect((await f.ui(apply)).ok).toBe(false);
  expect(fs.readFileSync(path.join(dir, 'Old.tsx'), 'utf8')).toBe(old);
  fs.writeFileSync(f.filename, original);
  expect((await f.ui(apply)).ok).toBe(true);
  expect(fs.readFileSync(path.join(dir, 'Old.tsx'), 'utf8')).toContain('export { New as Old }');
  expect(fs.readFileSync(f.filename, 'utf8')).toContain('import { New as Old } from "./New"');
});

test('a reviewed four-component grid binds the edited props and values', async () => {
  const f = fixture();
  const members = ['BlueSmall', 'BlueLarge', 'RedSmall', 'RedLarge'];
  const code =
    members
      .map(
        (name, i) =>
          'function ' +
          name +
          '(){return <span className="pill" style={{color:"' +
          (i < 2 ? 'blue' : 'red') +
          '",padding:' +
          (i % 2 ? 8 : 4) +
          ',gap:2}}>Info</span>}',
      )
      .join(' ') +
    ' export function GridPage(){return <><BlueSmall/><BlueLarge/><RedSmall/><RedLarge/></>}';
  fs.writeFileSync(f.filename, code);
  const { snapshot } = await (await f.ui({ action: 'component-catalog' })).json();
  const axes = [
    { prop: 'intent', values: ['info', 'danger'] },
    { prop: 'size', values: ['sm', 'lg'] },
  ];
  const selection = { file: 'App.tsx', members, axes, name: 'Pill' };
  const command = { action: 'consolidate-grid', snapshot, selection };
  expect((await f.ui(command, mcpToken)).status).toBe(401);
  const preview = await (await f.ui(command)).json();
  expect(preview.replacements).toBe(4);
  const apply = { ...command, review: preview.review };
  expect(
    (
      await f.ui({
        ...apply,
        selection: { ...selection, axes: [{ ...axes[0], prop: 'tone' }, axes[1]] },
      })
    ).ok,
  ).toBe(false);
  expect(
    (
      await f.ui({
        ...apply,
        selection: { ...selection, axes: [{ ...axes[0], values: ['new', 'old'] }, axes[1]] },
      })
    ).ok,
  ).toBe(false);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(code);
  expect((await f.ui(apply)).ok).toBe(true);
  expect(fs.readFileSync(f.filename, 'utf8')).toContain('<Pill intent="danger" size="lg"/>');
});

test('project workspace saves current inventory and reviewed tasks across restarts with stale-write guards', async () => {
  const f = fixture();
  const source =
    'function Legacy(){return <i>private-label</i>} export function Page(){return <Legacy/>}';
  fs.writeFileSync(f.filename, source);
  const read = async () => (await f.ui({ action: 'organize-tokens' })).json();
  const catalog = async () => (await f.ui({ action: 'component-catalog' })).json();
  const tokens = [
    { id: 'accent', name: '--accent', level: 'primitive', light: 'custom:color:#123456' },
  ];
  const save = { action: 'save-token-draft', tokens, revision: (await read()).revision };
  expect((await f.ui(save)).ok).toBe(true);
  const rules = { version: 1, deprecated: { Legacy: 'Current' } };
  const command = {
    action: 'save-design-workspace',
    snapshot: (await catalog()).snapshot,
    revision: (await read()).revision,
    previous: null,
    rules,
    reviewed: [],
  };
  expect((await f.ui(command, mcpToken)).status).toBe(401);
  expect((await f.ui({ ...command, rules: { version: 2 } })).ok).toBe(false);
  expect((await f.ui({ ...command, reviewed: ['fake'] })).ok).toBe(false);
  const workspace = await (await f.ui(command)).json();
  expect(workspace.inventory).toContainEqual({ name: 'Legacy', uses: 1, file: 'App.tsx' });
  expect(JSON.stringify(workspace)).not.toContain('private-label');
  expect((await f.ui(command)).ok).toBe(false);
  const { reviewed, ...task } = workspace.plan.tasks[0];
  expect(reviewed).toBe(false);
  const update = { ...command, previous: workspace.id, reviewed: [JSON.stringify(task)] };
  fs.writeFileSync(f.filename, source + ' ');
  expect((await f.ui(update)).ok).toBe(false);
  fs.writeFileSync(f.filename, source);
  expect((await f.ui(update)).ok).toBe(true);
  f.restart();
  expect((await catalog()).workspace.plan).toMatchObject({
    rules,
    tasks: [{ reviewed: true, kind: 'replace' }],
  });
  expect((await f.ui({ ...save, revision: command.revision, tokens: [] })).ok).toBe(true);
  const current = await read();
  expect(current.draft).toEqual([]);
  expect(JSON.parse(current.workspaceProject).tokens).toEqual(tokens);
  expect((await f.ui({ ...update, previous: (await catalog()).workspace.id })).ok).toBe(false);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(source);
});
test('restoring a checkpoint copies earlier rules and tokens without changing the current draft or source', async () => {
  const f = fixture();
  const source = 'function Legacy(){return <i/>} export function Page(){return <Legacy/>}';
  fs.writeFileSync(f.filename, source);
  const read = async () => (await f.ui({ action: 'organize-tokens' })).json();
  const catalog = async () => (await f.ui({ action: 'component-catalog' })).json();
  const tokens = [
    { id: 'accent', name: '--accent', level: 'primitive', light: 'custom:color:#123456' },
  ];
  const save = { action: 'save-token-draft', tokens, revision: (await read()).revision };
  expect((await f.ui(save)).ok).toBe(true);
  const rules = { version: 1, deprecated: { Legacy: 'Current' } };
  const command = {
    action: 'save-design-workspace',
    snapshot: (await catalog()).snapshot,
    revision: (await read()).revision,
    previous: null,
    rules,
    reviewed: [],
  };
  const first = await (await f.ui(command)).json();
  expect(first.history).toEqual([]);
  expect((await f.ui({ ...save, revision: command.revision, tokens: [] })).ok).toBe(true);
  const revision = (await read()).revision;
  const update = {
    ...command,
    previous: first.id,
    revision,
    rules: { version: 1, pascalCase: true },
  };
  const second = await (await f.ui(update)).json();
  expect(second.history).toMatchObject([{ id: first.id, hasTokens: true }]);
  expect(JSON.stringify(second)).not.toContain('--accent');
  expect((await read()).workspaceProject).toBeNull();
  const restore = {
    action: 'restore-design-workspace',
    snapshot: command.snapshot,
    revision,
    previous: second.id,
    restore: first.id,
  };
  expect((await f.ui(restore, mcpToken)).status).toBe(401);
  expect((await f.ui({ ...restore, revision: command.revision })).ok).toBe(false);
  expect((await f.ui({ ...restore, restore: second.id })).ok).toBe(false);
  fs.writeFileSync(f.filename, source + ' ');
  expect((await f.ui(restore)).ok).toBe(false);
  fs.writeFileSync(f.filename, source);
  f.restart();
  expect((await catalog()).workspace).toEqual(second);
  const restored = await (await f.ui(restore)).json();
  expect(restored.id).not.toBe(first.id);
  expect(restored.plan).toEqual(first.plan);
  expect(restored.history).toMatchObject([{ id: second.id, hasTokens: false }, { id: first.id }]);
  expect((await f.ui(restore)).ok).toBe(false);
  expect((await read()).draft).toEqual([]);
  expect(JSON.parse((await read()).workspaceProject).tokens).toEqual(tokens);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(source);
  let latest = restored;
  for (let i = 0; i < 9; i++)
    latest = await (await f.ui({ ...update, previous: latest.id })).json();
  expect(latest.history).toHaveLength(9);
  expect(latest.history.at(-1).id).toBe(restored.id);
  expect((await f.ui({ ...restore, previous: latest.id })).ok).toBe(false);
});
test('aggregate report is editor-only, localized and excludes source identifiers', async () => {
  const f = fixture();
  fs.writeFileSync(f.filename, 'export function Confidential(){return <span>secret-text</span>}');
  const request = { action: 'design-system-report', language: 'ja' };
  expect((await f.ui(request, mcpToken)).status).toBe(401);
  expect((await f.ui({ ...request, language: 'bad' })).status).toBe(400);
  const file = await (await f.ui(request)).json();
  expect(file.name).toBe('design-system-report.html');
  expect(file.content).toContain('デザインシステムレポート');
  expect(file.content).not.toMatch(/secret-text|Confidential|App\.tsx|<script/);
});

test('review, revalidate and undo both reference migrations from the editor', async () => {
  const f = fixture();
  const css = path.join(path.dirname(f.filename), 'theme.css');
  const original = '.a{color:var(--old)}';
  const jsx =
    'export function Badge(props){return <span {...props}/>};export function Page(){return <div style={{color:"var(--old)"}}><Badge tone="danger"/></div>}';
  fs.writeFileSync(css, original);
  fs.writeFileSync(f.filename, jsx);
  const tokens = [
    { id: 'accent', name: '--accent', level: 'primitive', light: 'custom:color:#123456' },
  ];
  const save = await f.ui({
    action: 'save-token-draft',
    tokens,
    revision: f.store.organizeTokens().revision,
  });
  expect(save.status).toBe(200);
  const revision = f.store.organizeTokens().revision;
  const scan = { action: 'reference-options', revision };
  expect((await f.ui(scan, mcpToken)).status).toBe(401);
  const { snapshot, components, variables } = await (await f.ui(scan)).json();
  expect(components).toContainEqual({ file: 'App.tsx', component: 'Badge' });
  expect(variables).toEqual(['--accent']);
  const selection = { kind: 'variable', from: '--old', to: '--accent', jsx: true };
  const input = { action: 'migrate-references', revision, snapshot, selection };
  expect((await f.ui(input, mcpToken)).status).toBe(401);
  expect((await f.ui({ ...input, content: 'forged' })).status).toBe(400);
  expect((await f.ui({ ...input, selection: { ...selection, to: '--missing' } })).status).toBe(409);
  const preview = await (await f.ui(input)).json();
  expect(preview.count).toBe(2);
  expect(preview.files).toHaveLength(2);
  expect(fs.readFileSync(css, 'utf8')).toBe(original);
  const apply = { ...input, review: preview.review };
  expect((await f.ui({ ...apply, selection: { ...selection, jsx: false } })).status).toBe(409);
  fs.writeFileSync(f.filename, jsx + ' ');
  expect((await f.ui(apply)).status).toBe(409);
  expect(fs.readFileSync(css, 'utf8')).toBe(original);
  fs.writeFileSync(f.filename, jsx);
  expect((await f.ui(apply)).status).toBe(200);
  expect(fs.readFileSync(css, 'utf8')).toContain('var(--accent)');
  expect(fs.readFileSync(f.filename, 'utf8')).toContain('var(--accent)');
  expect((await f.service.restoreHistory('undo', f.history, 'undo')).success).toBe(true);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(jsx);
  expect(fs.readFileSync(css, 'utf8')).toBe(original);
  const props = {
    ...input,
    selection: {
      kind: 'prop',
      file: 'App.tsx',
      component: 'Badge',
      from: 'tone',
      to: 'intent',
      variant: ['danger', 'critical'],
    },
  };
  const review = await (await f.ui(props)).json();
  expect(review.count).toBe(2);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(jsx);
  expect((await f.ui({ ...props, review: review.review })).status).toBe(200);
  expect(fs.readFileSync(f.filename, 'utf8')).toContain('intent="critical"');
  expect((await f.service.restoreHistory('undo-props', f.history, 'undo')).success).toBe(true);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(jsx);
});

test('the editor offers each public prop migration target and edits only its callers', async () => {
  const f = fixture();
  fs.writeFileSync(
    path.join(path.dirname(f.filename), 'Button.tsx'),
    `import {memo} from 'react';
export function Button(props){return <button {...props}/>}
export {Button as PrimaryButton};
export const StaticButton = memo(Button);`,
  );
  const original = `import {Button, PrimaryButton as Primary, StaticButton} from './Button';
const view=<><Button tone="a"/><Primary tone="b"/><StaticButton tone="c"/></>`;
  fs.writeFileSync(f.filename, original);
  await f.ui({
    action: 'save-token-draft',
    revision: f.store.organizeTokens().revision,
    tokens: [{ id: 'ink', name: '--ink', level: 'primitive', light: 'custom:color:#123456' }],
  });
  const revision = f.store.organizeTokens().revision;
  const { snapshot, components } = await (
    await f.ui({ action: 'reference-options', revision })
  ).json();
  const targets = ['Button', 'PrimaryButton', 'StaticButton'].map((component) => ({
    file: 'Button.tsx',
    component,
  }));
  expect(components).toEqual(expect.arrayContaining(targets));
  for (const [index, target] of targets.entries()) {
    const input = {
      action: 'migrate-references',
      revision,
      snapshot,
      selection: { kind: 'prop', ...target, from: 'tone', to: 'intent' },
    };
    const preview = await (await f.ui(input)).json();
    expect(preview.count).toBe(1);
    expect((await f.ui({ ...input, review: preview.review })).status).toBe(200);
    const tag = ['Button', 'Primary', 'StaticButton'][index];
    expect(fs.readFileSync(f.filename, 'utf8')).toBe(
      original.replace('<' + tag + ' tone=', '<' + tag + ' intent='),
    );
    expect((await f.service.restoreHistory('undo-' + index, f.history, 'undo')).success).toBe(true);
  }
});

test('prop migration rechecks directory imports before apply and keeps explicit paths', async () => {
  const f = fixture();
  const root = path.dirname(f.filename);
  fs.mkdirSync(path.join(root, 'Badge'));
  fs.writeFileSync(
    path.join(root, 'Badge/index.tsx'),
    'export function Badge(props){return <span {...props}/>}',
  );
  const original = `import {Badge} from './Badge'; import {Badge as Exact} from './Badge/index.tsx';
const view=<><Badge tone="danger"/><Exact tone="danger"/></>`;
  fs.writeFileSync(f.filename, original);
  await f.ui({
    action: 'save-token-draft',
    revision: f.store.organizeTokens().revision,
    tokens: [{ id: 'ink', name: '--ink', level: 'primitive', light: 'custom:color:#123456' }],
  });
  const revision = f.store.organizeTokens().revision;
  const { snapshot } = await (await f.ui({ action: 'reference-options', revision })).json();
  const input = {
    action: 'migrate-references',
    revision,
    snapshot,
    selection: {
      kind: 'prop',
      file: 'Badge/index.tsx',
      component: 'Badge',
      from: 'tone',
      to: 'intent',
    },
  };
  const before = await (await f.ui(input)).json();
  expect(before.count).toBe(2);
  fs.writeFileSync(path.join(root, 'Badge.ts'), 'export const Badge = () => null;');
  expect((await f.ui({ ...input, review: before.review })).status).toBe(409);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(original);
  const after = await (await f.ui(input)).json();
  expect(after.count).toBe(1);
  expect((await f.ui({ ...input, review: after.review })).status).toBe(200);
  expect(fs.readFileSync(f.filename, 'utf8')).toBe(
    original.replace('<Exact tone', '<Exact intent'),
  );
});

test('versions capture reviewed public APIs and reject stale changes even with unchanged tokens', async () => {
  const f = fixture();
  const read = async () => (await f.ui({ action: 'organize-tokens' })).json();
  const inspect = async () => (await f.ui({ action: 'version-contracts' })).json();
  const token = { id: 'ink', name: '--ink', level: 'primitive', light: 'custom:color:#123456' };
  expect(
    (await f.ui({ action: 'save-token-draft', tokens: [token], revision: (await read()).revision }))
      .ok,
  ).toBe(true);
  const capture = async (version: string, previous: string | null, reviewedSources: string) =>
    f.ui({
      action: 'save-token-version',
      version,
      previous,
      reviewedSources,
      revision: (await read()).revision,
    });
  const initial = await inspect();
  expect(initial.api.components).toMatchObject([{ component: 'Header' }]);
  expect(JSON.stringify(initial)).not.toContain('Hero');
  expect((await capture('1.0.0', null, initial.snapshot)).ok).toBe(true);
  fs.writeFileSync(f.filename, 'export function Tag(){return <b>Private</b>}');
  expect((await capture('2.0.0', '1.0.0', initial.snapshot)).ok).toBe(false);
  expect((await read()).versions).toHaveLength(1);
  const next = await inspect();
  expect((await capture('2.0.0', '1.0.0', next.snapshot)).ok).toBe(true);
  f.restart();
  const records = (await read()).versions;
  expect(records[0].componentApi).toEqual(initial.api);
  expect(records[1].componentApi.components).toMatchObject([{ component: 'Tag' }]);
  fs.writeFileSync(f.filename, 'export function Broken(');
  const partial = await inspect();
  expect(partial.skipped).toBe('incomplete');
  expect((await capture('2.0.1', '2.0.0', partial.snapshot)).ok).toBe(true);
  const last = (await read()).versions.at(-1);
  expect(last.componentApiSkipped).toBe('incomplete');
  expect(last.componentApi).toBeUndefined();
});

test('an agent lists open token decisions and suggests choices for review', async () => {
  const f = fixture();
  const css = path.join(path.dirname(f.filename), 'theme.css');
  const source = '.a{gap:14px;margin:2em}.b{gap:14px;margin:2em}';
  fs.writeFileSync(css, source);
  const listed = (await f.tool('review_token_candidates', { action: 'decide' })).result
    .structuredContent;
  expect(listed).toMatchObject({
    total: 1,
    candidates: [{ key: 'spacing:2em', reason: 'relative', uses: 2 }],
  });
  expect(listed.candidates[0].replaceable).toBe(2);
  const choice = { key: 'spacing:2em', action: 'ignore', reason: '文字に合わせた余白です' };
  const invalid = await f.tool('propose_token_choices', {
    revision: listed.revision,
    choices: [{ ...choice, action: 'merge' }],
  });
  expect(invalid.result.isError).toBe(true);
  const proposed = await f.tool('propose_token_choices', {
    revision: listed.revision,
    choices: [choice],
  });
  expect(proposed.result.structuredContent).toEqual({ pending: 1 });
  const found = await (await f.ui({ action: 'discover-tokens' })).json();
  expect(found.advice).toEqual([choice]);
  const adopted = await (
    await f.ui({ action: 'resolve-advice', keys: ['spacing:2em'], adopt: true })
  ).json();
  expect(adopted.advice).toEqual([]);
  expect(
    adopted.candidates.find((item: { key: string }) => item.key === 'spacing:2em').action,
  ).toBe('ignore');
  expect(fs.readFileSync(css, 'utf8')).toBe(source);
});

test('MCP migration advice is scoped to the reviewed source and never selects or writes a token', async () => {
  const f = fixture();
  const css = path.join(path.dirname(f.filename), 'theme.css');
  const source = '.primary{background:#078568}.chart{color:#078568}';
  fs.writeFileSync(css, source);
  const draft = await (await f.ui({ action: 'organize-tokens' })).json();
  const tokens = [
    { id: 'brand', name: '--brand', level: 'primitive', light: 'color:#078568' },
    { id: 'action', name: '--action', level: 'semantic', light: 'brand' },
  ];
  await f.ui({ action: 'save-token-draft', revision: draft.revision, tokens });
  const { revision, snapshot, sites } = (await f.tool('review_migration_targets', {})).result
    .structuredContent;
  expect(sites).toHaveLength(2);
  const choice = { index: sites[0].index, name: '--action', reason: 'Primary action' };
  const propose = (choices: (typeof choice)[]) =>
    f.tool('propose_migration_targets', { revision, snapshot, choices });
  expect((await propose([choice, choice])).result.isError).toBe(true);
  expect((await propose([{ ...choice, name: '--other' }])).result.isError).toBe(true);
  expect((await propose([choice])).result.structuredContent).toEqual({ pending: 1 });
  const scan = async () => (await f.ui({ action: 'scan-token-migration', revision })).json();
  expect((await scan()).advice).toEqual([choice]);
  expect(fs.readFileSync(css, 'utf8')).toBe(source);
  fs.writeFileSync(css, source + '/* changed */');
  expect((await propose([choice])).result.isError).toBe(true);
  const updated = await (await f.ui({ action: 'organize-tokens' })).json();
  expect(
    (await (await f.ui({ action: 'scan-token-migration', revision: updated.revision })).json())
      .advice,
  ).toEqual([]);
});
