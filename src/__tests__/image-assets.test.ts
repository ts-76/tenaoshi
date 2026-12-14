import { detailError, setLanguage } from '../../packages/overlay/src/react-editor/language.js';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { scanImages } from '../../packages/server/src/image-assets.js';
import { ProjectPaths } from '../../packages/server/src/project-paths.js';
import { MutationService, contentDigest } from '../../packages/server/src/mutation-service.js';

const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tenaoshi-images-'));
  roots.push(root);
  const file = path.join(root, 'App.tsx');
  const dir = path.join(root, 'public');
  fs.mkdirSync(dir);
  const image = path.join(dir, 'a b.png');
  fs.writeFileSync(image, 'original');
  const service = new MutationService(root);
  async function edit(source: string, src: string, alt?: string, embed = false) {
    fs.writeFileSync(file, source);
    const result = await service.execute(crypto.randomUUID(), [
      {
        operationId: 'one',
        filePath: 'App.tsx',
        line: 1,
        column: source.indexOf(alt === undefined ? '<img' : '<') + 1,
        expectedDigest: contentDigest(source),
        change: { type: 'image', src, alt, embed },
      },
    ]);
    return { result, code: fs.readFileSync(file, 'utf8') };
  }
  return { root, dir, image, edit, service };
}
test('only existing public raster paths are accepted, without following links', async () => {
  const { root, dir, edit } = project();
  fs.writeFileSync(path.join(root, 'outside.png'), 'outside');
  fs.symlinkSync(path.join(root, 'outside.png'), path.join(dir, 'link.png'));
  fs.linkSync(path.join(root, 'outside.png'), path.join(dir, 'hard.png'));
  fs.symlinkSync(root, path.join(dir, 'loop'));
  fs.writeFileSync(path.join(dir, '.hidden.png'), 'hidden');
  for (const name of ['Launch #1.png', 'Design & product.png'])
    fs.writeFileSync(path.join(dir, name), 'asset');
  expect(scanImages(new ProjectPaths(root)).images).toEqual(['/a%20b.png']);
  for (const src of [
    '/Launch%20%231.png',
    '/Design%20%26%20product.png',
    '/link.png',
    '/hard.png',
    '/loop/outside.png',
    '/../outside.png',
    '/%2e%2e/outside.png',
    '//host/a.png',
    '/gone.jpg',
  ]) {
    const original = 'const a=<figure/>';
    const { result, code } = await edit(original, src, '');
    expect(result.success).toBe(false);
    expect(code).toBe(original);
  }
});
test('insert before a caption, retain alt expressions and avoid writing image bytes', async () => {
  const { edit, image } = project();
  const added = await edit(
    'const a=<figure><figcaption>A</figcaption></figure>',
    '/a%20b.png',
    'A "cat" & <dog>',
  );
  expect(added.result.success).toBe(true);
  expect(added.code).toMatch(/<img .*?alt=.*?<figcaption>/s);
  const replaced = await edit(
    'const a=<img src="/old.png" alt={label} width={40} />',
    '/a%20b.png',
  );
  expect(replaced.result.success).toBe(true);
  expect(replaced.code).toContain('/a%20b.png');
  expect(replaced.code).toContain('alt={label} width={40}');
  expect(fs.readFileSync(image, 'utf8')).toBe('original');
});
test.each([
  '<img src={logo}/>',
  '<img src="./logo.png"/>',
  '<img {...props} src="/a.png"/>',
  '<img src="/a.png" srcSet={choices}/>',
  '<picture><img src="/a.png"/></picture>',
])('preserves unsupported references in %s', async (jsx) => {
  const { edit } = project();
  const original = 'const a=' + jsx;
  const { result, code } = await edit(original, '/a%20b.png');
  expect(result.success).toBe(false);
  expect(code).toBe(original);
});

test.each([
  'textarea defaultValue="note"',
  'select',
  'option',
  'script',
  'style',
  'picture',
  'svg',
  'table',
])('rejects image placement in %s', async (parent) => {
  const { edit } = project();
  const original = 'const a=<' + parent + '/>';
  const { result, code } = await edit(original, '/a%20b.png', 'alt');
  expect(result.success).toBe(false);
  expect(code).toBe(original);
});

test('preserves @ in Vite image URLs without exposing special routes', async () => {
  const { root, dir, edit } = project();
  for (const folder of ['@fs', '@id', '@brand', '@vite', 'brand @2x']) {
    fs.mkdirSync(path.join(dir, folder));
    fs.writeFileSync(path.join(dir, folder, 'logo@2x.png'), 'asset');
  }
  for (const name of ['client.png', 'env.png'])
    fs.writeFileSync(path.join(dir, '@vite', name), 'asset');
  fs.writeFileSync(path.join(dir, 'logo@2x.png'), 'asset');
  expect(scanImages(new ProjectPaths(root)).images).toEqual([
    '/@brand/logo@2x.png',
    '/@vite/logo@2x.png',
    '/a%20b.png',
    '/brand%20@2x/logo@2x.png',
    '/logo@2x.png',
  ]);
  const source = 'const a=<img src="/original.png" alt="logo" />';
  const { result, code } = await edit(source, '/logo@2x.png');
  expect(result.success).toBe(true);
  expect(code).toContain('/logo@2x.png');
  expect((await edit(source, '/@brand/logo@2x.png')).code).toContain('/@brand/logo@2x.png');
  for (const url of [
    '/@vite/client.png',
    '/@vite/env.png',
    '/@fs/logo@2x.png',
    '/@id/logo@2x.png',
    '/logo%402x.png',
  ]) {
    expect((await edit(source, url)).code).toBe(source);
  }
});

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
test('rejects invalid image names, signatures and sizes', () => {
  const { service } = project();
  for (const name of ['../a.png', 'a.svg', 'a.jpg', 'a#b.png', 'a\\b.png', 'a.png.js'])
    expect(() => service.stageImage(name, png)).toThrow();
  expect(() => service.stageImage('a.png', Buffer.alloc(80))).toThrow();
  expect(() => service.stageImage('a.png', Buffer.alloc(5242881))).toThrow();
});
test('failed placement rolls back only its new image and preserves collisions', async () => {
  const { service, edit, dir } = project();
  const file = path.join(dir, 'assets', 'new.png');
  const bad = await edit('const App = <textarea />', service.stageImage('new.png', png), 'New');
  expect(bad.result.success).toBe(false);
  expect(fs.existsSync(file)).toBe(false);
  fs.writeFileSync(file, 'existing');
  const collision = await edit('const App = <main />', service.stageImage('new.png', png), 'New');
  expect(collision.result.error).toMatch(/already exists/);
  expect(fs.readFileSync(file, 'utf8')).toBe('existing');
  expect(collision.code).toBe('const App = <main />');
});
test('imports refuse a symlink even to an in-project directory', async () => {
  const { service, edit, dir, root } = project();
  fs.symlinkSync(root, path.join(dir, 'assets'), 'dir');
  const result = await edit('const App = <main />', service.stageImage('new.png', png), 'New');
  expect(result.result.success).toBe(false);
  expect(fs.existsSync(path.join(root, 'new.png'))).toBe(false);
});

test('a newly imported file can be placed even when the picker is full', async () => {
  const { dir, root, service, edit } = project();
  const assets = path.join(dir, 'assets');
  fs.mkdirSync(assets);
  for (let i = 0; i < 320; i++) fs.writeFileSync(path.join(assets, i + '.png'), png);
  const paths = new ProjectPaths(root);
  const { images, limited } = scanImages(paths);
  expect(limited).toBe(true);
  const name = fs.readdirSync(assets).find((file) => !images.includes('/assets/' + file))!;
  fs.unlinkSync(path.join(assets, name));
  const { result, code } = await edit('const App = <main />', service.stageImage(name, png), 'New');
  expect(result.success).toBe(true);
  expect(code).toContain('/assets/' + name);
  expect(fs.readFileSync(path.join(assets, name))).toEqual(png);
});

test('shows specific Japanese recovery steps for server image errors and preserves English', async () => {
  const { service, dir, edit } = project();
  const file = path.join(dir, 'assets', 'logo.png');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, 'existing');
  const collision = await edit('const App = <main />', service.stageImage('logo.png', png), 'Logo');
  expect(collision.result.error).toMatch(/Rename the local file/);
  expect(fs.readFileSync(file, 'utf8')).toBe('existing');

  vi.stubGlobal('document', { documentElement: { lang: 'en' } });
  vi.stubGlobal('localStorage', { setItem: vi.fn() });
  try {
    setLanguage('ja');
    for (const name of ['a-b.png', 'logo@2x.png'])
      expect(() => service.stageImage(name, png)).not.toThrow();
    // The dialog stringifies both the rejected mutation and errors from PUT.
    const diagnostic = String(new Error(collision.result.error));
    expect(detailError(diagnostic)).toContain('ローカルファイルの名前を変更');
    for (const [name, data, action] of [
      ['a#b.png', png, 'a-b.png'],
      ['logo.jpg', png, '正しい形式で書き出し直す'],
      ['large.png', Buffer.alloc(5242881), '5 MiB以下の画像を選んでください'],
    ] as const) {
      const error = await Promise.resolve()
        .then(() => service.stageImage(name, data))
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect(detailError(String(error))).toContain(action);
    }
    setLanguage('en');
    expect(detailError(diagnostic)).toBe(diagnostic);
  } finally {
    setLanguage('en');
    vi.unstubAllGlobals();
  }
});

test('validate pasted markup again at write time and emit only literal JSX', async () => {
  const { service, root } = project();
  const source = 'const App = <main />';
  const file = path.join(root, 'App.tsx');
  fs.writeFileSync(file, source);
  async function insert(markup: string, original = source) {
    return service.execute(crypto.randomUUID(), [
      {
        operationId: 'paste',
        filePath: 'App.tsx',
        line: 1,
        column: source.indexOf('<') + 1,
        expectedDigest: contentDigest(original),
        change: { type: 'clipboard-markup', markup },
      },
    ]);
  }
  const paragraph = 'const App = <p />';
  fs.writeFileSync(file, paragraph);
  expect((await insert('<p>nested</p>', paragraph)).success).toBe(false);
  expect(fs.readFileSync(file, 'utf8')).toBe(paragraph);
  fs.writeFileSync(file, source);
  for (const markup of [
    '<img src="https://example.org/x"/>',
    '<span onclick="run()">Hi</span>',
    '<svg><foreignObject/></svg>',
    '<svg><path fill="url(#a)"/></svg>',
    '<div>{run()}</div>',
    '<div/><script/>',
    '<div style="display:none"/>',
    '<div>'.repeat(30) + '</div>'.repeat(30),
    '<span>' + 'あ'.repeat(12000) + '</span>',
    '<span>' + 'x'.repeat(32768) + '</span>',
  ]) {
    expect((await insert(markup)).success).toBe(false);
    expect(fs.readFileSync(file, 'utf8')).toBe(source);
  }
  expect(
    (
      await insert(
        '<svg viewBox="0 0 16 16"><title>A &amp; B</title><path stroke-width="2" d="M0 0 L8 8"/></svg>',
      )
    ).success,
  ).toBe(true);
  const result = fs.readFileSync(file, 'utf8');
  expect(result).toContain('strokeWidth');
  expect(result).toContain('A & B');
  fs.writeFileSync(file, source + ' // user');
  expect((await insert('<strong>test</strong>')).success).toBe(false);
  expect(fs.readFileSync(file, 'utf8')).toBe(source + ' // user');
});

test('refuse clipboard images whose encoded JSX would exceed the inspection limit', async () => {
  const { service, edit, dir } = project();
  const source = 'const App = <main />';
  const padded = Buffer.concat([png.subarray(0, -12), Buffer.alloc(400 * 1024), png.subarray(-12)]);
  const { result, code } = await edit(
    source,
    service.stageImage('large.png', padded),
    'Large',
    true,
  );
  expect(result.success).toBe(false);
  expect(JSON.stringify(result)).toContain('512 KiB source limit');
  expect(code).toBe(source);
  expect(fs.readdirSync(dir)).toEqual(['a b.png']);
});

test.each(['file', 'link'])(
  'explains invalid asset directories without changing the %s',
  async (kind) => {
    const { service, edit, dir, root } = project();
    const dest = path.join(dir, 'assets');
    if (kind === 'file') fs.writeFileSync(dest, 'keep');
    else fs.symlinkSync(root, dest, 'dir');
    const { result } = await edit(
      'const App = <main />',
      service.stageImage('new.png', png),
      'New',
    );
    expect(result.success).toBe(false);
    vi.stubGlobal('document', { documentElement: { lang: 'en' } });
    vi.stubGlobal('localStorage', { setItem: vi.fn() });
    try {
      setLanguage('ja');
      expect(detailError(String(result.error))).toContain('public と public/assets');
      expect(detailError(String(result.error))).toContain('実フォルダー');
    } finally {
      setLanguage('en');
      vi.unstubAllGlobals();
    }
    expect(fs.existsSync(path.join(root, 'new.png'))).toBe(false);
    if (kind === 'file') expect(fs.readFileSync(dest, 'utf8')).toBe('keep');
    else expect(fs.readlinkSync(dest)).toBe(root);
  },
);
