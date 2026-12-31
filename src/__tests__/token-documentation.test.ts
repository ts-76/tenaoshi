import { createHash } from 'node:crypto';
import { test, expect } from 'vite-plus/test';
import { designSystemSite } from '../../packages/token-discovery/src/documentation.js';
import { organizeTokens, type DraftToken } from '../../packages/token-discovery/src/index.js';

const plan = organizeTokens([
  { file: 'tokens.css', css: '.x{color:red;background:#123456;padding:8px}' },
]);
const draft: DraftToken[] = [
  { id: 'p', name: '--red', level: 'primitive', light: 'color:#ff0000', dark: 'color:#123456' },
  { id: 's', name: '--action', level: 'semantic', light: 'p' },
  { id: 'g', name: '--gap', level: 'primitive', light: 'spacing:8px' },
];
const empty = { components: [], limited: false, skipped: 0 };
test('documentation resolves draft modes, previews references and restricts executable code', () => {
  const file = designSystemSite(plan, draft, empty);
  expect(file.name).toBe('design-system.html');
  expect(file.content).toContain('background-color:#ff0000');
  expect(file.content).toContain('background-color:#123456');
  expect(file.content).toContain('width:8px');
  expect(file.content).toContain('← --red');
  expect(file.content).toContain('No components detected');
  expect(file.content).not.toContain('Partial scan');
  const script = file.content.match(/<script>([^]*?)<\/script>/)![1];
  expect(file.content).toContain('sha256-' + createHash('sha256').update(script).digest('base64'));
  expect(() => designSystemSite(plan, [draft[1]], empty)).toThrow();
});
test('component examples and usage locations never enter executable contexts', () => {
  const attack = '</script><img src=x onerror=alert(1)>';
  const site = { file: 'App&Main.tsx', line: 2, column: 4 };
  const component = {
    ...site,
    name: 'Button',
    signature: attack,
    example: '<Button />',
    tag: 'button',
    uses: [site],
    duplicates: [attack],
    fields: [
      {
        property: 'padding',
        prop: 'size',
        values: [
          { label: 'sm', value: 8 },
          { label: attack, value: attack },
        ],
      },
    ],
  };
  const { content } = designSystemSite(plan, draft, {
    ...empty,
    limited: true,
    components: [component],
  });
  expect(content).toContain('Partial scan');
  expect(content).toContain('App&amp;Main.tsx:2:4');
  expect(content).toContain('Usage · 1');
  expect(content).toContain('sm = 8');
  expect(content).toContain('&lt;Button /&gt;');
  expect(content).not.toContain('<img');
  expect(content.match(/<\/script>/g)).toHaveLength(1);
});
