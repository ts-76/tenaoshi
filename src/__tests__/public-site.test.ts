import { createHash } from 'node:crypto';
import { expect, test } from 'vite-plus/test';
import {
  publicDesignSystemSite,
  designSystemSite,
} from '../../packages/token-discovery/src/documentation.js';
import { componentCatalog } from '../../packages/token-discovery/src/components.js';
import type { TokenPlan, DraftToken } from '../../packages/token-discovery/src/organize.js';

const plan: TokenPlan = { entries: [], limited: false, skipped: 0, usage: null, step: null };
const tokens: DraftToken[] = [
  {
    id: 'private_id',
    name: '--brand',
    level: 'primitive',
    light: 'custom:color:#123456',
    dark: 'custom:color:#abcdef',
  },
  { id: 'accent', name: '--accent', level: 'semantic', light: 'private_id' },
];
const catalog = componentCatalog([
  {
    file: 'private/folder/Secret.tsx',
    code: `
function PrivateWidget(){return <div/>}
function HiddenImpl(p:{tone:"quiet"|"solid"; label?:string}){return <span className="internal-style">confidential</span>}
export {HiddenImpl as Button};
export default function PrivateDefault(){return <HiddenImpl tone="wrong-value"/>}
`,
  },
]);
test('public docs expose the declared API and tokens without source metadata', () => {
  const [page, sheet] = publicDesignSystemSite(plan, tokens, catalog, { brand: 'Ocean' });
  expect(page.name).toBe('index.html');
  expect(sheet.name).toBe('tokens.css');
  expect(sheet.content).toContain('--accent: var(--brand)');
  expect(sheet.content).toContain('--brand: #abcdef');

  expect(page.content).toContain('href="./tokens.css" download');
  expect(page.content).toContain('Brand · Ocean');
  expect(page.content).toContain('Components · 2');
  expect(page.content).toContain('>Button</a>');
  expect(page.content).toContain('Default export');
  expect(page.content).toContain('tone</code> · Required');
  expect(page.content).toContain('&quot;quiet&quot;');
  expect(page.content).toContain('label</code> · Optional');
  expect(page.content + sheet.content).not.toMatch(
    /private|HiddenImpl|confidential|internal-style|wrong-value|Secret|Usage ·|API diagnostics|<th>Uses|\.tsx/i,
  );
  expect(designSystemSite(plan, tokens, catalog).content).toContain('private/folder/Secret.tsx');
});
test('public site keeps the static search handler and escapes public labels', () => {
  const hostile = '</script><img src=x>';
  const catalog = componentCatalog([
    { file: 'local.tsx', code: `export function Card(p:{size:"${hostile}"}){return <span/>}` },
  ]);
  const [{ content }] = publicDesignSystemSite(plan, tokens, catalog, { brand: hostile });
  expect(content).not.toContain('<img');
  expect(content).toContain('&lt;/script&gt;');
  expect(content).not.toMatch(/https?:\/\//);
  const script = content.match(/<script>([^]*?)<\/script>/)![1];
  expect(content).toContain('sha256-' + createHash('sha256').update(script).digest('base64'));
});
test('rejects incomplete scans and allows token-only projects', () => {
  expect(() => publicDesignSystemSite({ ...plan, limited: true }, tokens, catalog)).toThrow(
    /complete scan/,
  );
  expect(() => publicDesignSystemSite(plan, tokens, { ...catalog, skipped: 1 })).toThrow(
    /complete scan/,
  );
  expect(publicDesignSystemSite(plan, tokens, componentCatalog([]))[0].content).toContain(
    'Components · 0',
  );
});
test('public variant preview maps declared styles and aliases to both themes', () => {
  const code = `export function PreviewBadge({tone,size}:{tone:"cool"|"warm";size:"sm"|"lg"}){
    const colors={cool:"var(--accent)",warm:"#aa3322"};
    const spacing={sm:4,lg:12};
    return <span className="internal-class" style={{color:colors[tone],padding:spacing[size],fontWeight:600}}>private text</span>
  }`;
  const docs = componentCatalog([{ file: 'hidden.tsx', code }]);
  const [{ content }] = publicDesignSystemSite(plan, tokens, docs);
  expect(content).toContain('aria-label="PreviewBadge · tone"');
  expect(content).toContain('aria-label="PreviewBadge · size"');
  expect(content).toContain(
    'data-sample="light" style="font-weight:600;color:#123456;padding:4px"',
  );
  expect(content).toContain('data-sample="dark" style="font-weight:600;color:#abcdef;padding:4px"');
  expect(content).toContain('data-light="color:#aa3322" data-dark="color:#aa3322">warm</option>');
  expect(content).not.toMatch(/private text|internal-class|hidden\.tsx/);
});
test('do not expose unknown axes, unlisted choices, private variables or unsafe style values', () => {
  for (const mapping of [
    'cold:"red",warm:"var(--confidential)"',
    'cold:"red",warm:"red;display:none"',
    'cold:"red",warm:"url(internal)"',
    'cold:"red",warm:"blue",privateValue:"green"',
  ]) {
    const code =
      'export function Chip({tone}:{tone:"cold"|"warm"}){const colors={' +
      mapping +
      '};return <span style={{color:colors[tone]}}/>}';
    const [{ content }] = publicDesignSystemSite(
      plan,
      tokens,
      componentCatalog([{ file: 'test.tsx', code }]),
    );
    expect(content).not.toMatch(
      /class="variant-preview"|--confidential|red;display:none|url\(internal\)|privateValue/,
    );
  }
});

test('renders an entry for every public component binding', () => {
  const docs = componentCatalog([
    {
      file: 'UI.tsx',
      code: 'export function Button(p:{tone:string}){return <button/>} export {Button as PrimaryButton}',
    },
  ]);
  const [{ content }] = publicDesignSystemSite(plan, tokens, docs);
  expect(content).toContain('>PrimaryButton</a>');
  expect(content).toContain('>Button</a>');
});
