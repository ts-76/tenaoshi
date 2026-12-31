import { expect, test } from 'vite-plus/test';
import { componentCatalog } from '../../packages/token-discovery/src/components.js';
import { designSystemSite } from '../../packages/token-discovery/src/documentation.js';
import type { DraftToken, TokenPlan } from '../../packages/token-discovery/src/organize.js';

const plan: TokenPlan = { entries: [], usage: null, step: null, limited: false, skipped: 0 };
const draft: DraftToken[] = [
  { id: 'base', name: '--base', level: 'primitive', light: 'custom:color:#ff0000' },
  { id: 'tone', name: '--tone', level: 'semantic', light: 'base' },
];
function site(brand: string) {
  return designSystemSite(
    plan,
    draft,
    {
      limited: false,
      skipped: 0,
      components: [
        {
          file: 'button.tsx',
          line: 1,
          column: 1,
          name: 'Button',
          signature: 'Button()',
          example: '',
          uses: [],
          duplicates: [],
          tag: 'button',
          fields: [
            {
              prop: 'tone',
              property: 'color',
              values: [
                { label: 'alert', value: 'var(--tone)' },
                { label: 'plain', value: 'var(--unknown)' },
              ],
            },
            {
              prop: 'tone',
              property: 'padding',
              values: [
                { label: 'alert', value: 8 },
                { label: 'plain', value: 4 },
              ],
            },
          ],
        },
      ],
    },
    { brand },
  ).content;
}

test('offline site links aliases and known component references to category cards', () => {
  const html = site('Primary');
  expect(html).toContain('Brand · Primary');
  expect(html).toContain('id="token-base" data-category="color"');
  expect(html).toContain('href="#token-base">← --base');
  expect(html).toContain('href="#token-tone">alert = var(--tone)');
  expect(html).not.toContain('href="#token-unknown"');
  expect(html).toContain('Token category<select');
  expect(html).toContain('Preview mode<select');
  expect(html.match(/<select aria-label="tone">/g)).toHaveLength(1);
  expect(html.match(/data-option="1"/g)).toHaveLength(2);
  expect(html).toContain('<dt>padding</dt>');
});

test('user-controlled branding cannot alter the document or the static handler', () => {
  const html = site('</title><script>alert("x")</script>');
  expect(html).toContain('&lt;/title&gt;&lt;script&gt;');
  expect(html.match(/<script>/g)).toHaveLength(1);
  expect(html.split('<script>')[1]).toEqual(site('Other').split('<script>')[1]);
});

test('offline API reference links dependencies and describes declared props and invalid usages', () => {
  const catalog = componentCatalog([
    {
      file: 'Buttons.tsx',
      code: `function Badge({tone,label}:{tone:'solid'|'quiet';label?:string}){return <b>{label}</b>}
      function Example(){return <Badge tone="wrong"/>}`,
    },
  ]);
  const html = designSystemSite(plan, draft, catalog).content;
  expect(html).toContain('<caption>Props</caption>');
  expect(html).toContain(
    '<code>tone</code></th><td>Required</td><td><code>&quot;solid&quot;</code> | <code>&quot;quiet&quot;</code></td><td>1</td>',
  );
  expect(html).toContain('<code>label</code></th><td>Optional</td><td>string</td><td>0</td>');
  expect(html).toContain('API diagnostics · 1');
  expect(html).toContain('Unexpected variant · <code>tone=&quot;wrong&quot;</code>');
  expect(html).toContain('Buttons.tsx:2:');
  const badge = catalog.components.findIndex((d) => d.name === 'Badge');
  expect(html).toContain(
    `<h4>Dependencies</h4><ul><li><a href="#component-${badge}">Badge</a> · 1`,
  );
});

test('unverified props, choices and diagnostics stay escaped in partial API entries', () => {
  const catalog = componentCatalog([
    { file: 'Example.tsx', code: 'function Button({disabled}){return <button/>}' },
  ]);
  const attack = '</code><img src=x onerror=alert(1)>';
  const api = catalog.components[0].api!;
  api.props[0].values = [attack];
  api.diagnostics.push({
    kind: 'variant-name',
    prop: attack,
    value: attack,
    expected: [attack],
    file: attack,
    line: 2,
    column: 1,
  });
  const html = designSystemSite(plan, draft, catalog).content;
  expect(html).toContain('Partial API.');
  expect(html).toContain('Unconfirmed');
  expect(html).not.toContain('Optional');
  expect(html).toContain('&lt;img');
  expect(html).not.toContain('<img');
  expect(html.split('<script>')[1]).toEqual(site('Primary').split('<script>')[1]);
});
