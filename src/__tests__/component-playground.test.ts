import { expect, test } from 'vite-plus/test';
import { componentCatalog } from '../../packages/token-discovery/src/components.js';
import { playground, sampleStyles } from '../../packages/overlay/src/react-editor/playground.js';

const doc = componentCatalog([
  {
    file: 'Badge.tsx',
    code: `
type Title=string;
export function Badge({tone,label,disabled,count,notify}:{tone:'small'|'large';label:Title;disabled:boolean;count?:number;notify:()=>void}){
const colors={small:'red',large:'blue'};
return <span style={{color:colors[tone]}}>{label}</span>
}
const Screen=()=> <><Badge tone="small" label="private sample"/><Badge tone={"large"}/><Badge tone={other}/><Badge tone="small" {...rest}/></>;
`,
  },
]).components.find((d) => d.name === 'Badge')!;
test('typed controls reflect static variants without storing free text or matching uncertain uses', () => {
  const model = playground(doc, new Map());
  expect(model.example).toBe('<Badge tone="small" label={""} disabled={false} />');
  expect(model.missing).toEqual(['notify']);
  expect(model.matches).toEqual([doc.uses[0]]);
  expect(JSON.stringify(doc.api)).not.toContain('private sample');
  const changed = playground(
    doc,
    new Map([
      ['tone', 'large'],
      ['count', '4'],
      ['disabled', 'true'],
    ]),
  );
  expect(changed.matches).toEqual([doc.uses[1]]);
  expect(changed.example).toContain('disabled={true} count={4}');
  expect(changed.selected('tone')).toBe('large');
});
test('escape hostile text, omit disabled props and reject non-finite numbers', () => {
  const model = playground(
    doc,
    new Map([
      ['label', '"} /><script>'],
      ['count', '1e999'],
    ]),
  );
  expect(model.example).not.toContain('<script>');
  expect(model.example).not.toContain('count=');
  expect(model.missing).toContain('count');
  expect(playground(doc, new Map([['count', null]])).example).not.toContain('count=');
});

test('compose repeated docs with independent choices, overrides and safe styles', () => {
  const cool = playground(doc, new Map());
  const warm = playground(doc, new Map([['tone', 'large']]));
  expect(sampleStyles(doc, [], warm.selected, new Map(), false).style.color).toBe('blue');
  expect(sampleStyles(doc, [], cool.selected, new Map(), false).style.color).toBe('red');
  const unsafe = {
    ...doc,
    fields: [
      { property: 'backgroundColor', values: [{ label: '', value: 'url(https://example.com)' }] },
      { property: 'color', values: [{ label: '', value: 'red;display:none' }] },
      { property: 'position', values: [{ label: '', value: 'fixed' }] },
      { property: 'padding', values: [{ label: '', value: 8 }] },
    ],
  };
  expect(sampleStyles(unsafe, [], cool.selected, new Map(), true).style).toEqual({ padding: 8 });
  const tokens = new Map([['color', '--accent']]);
  const graph: Parameters<typeof sampleStyles>[1] = [
    {
      name: '--accent',
      level: 'primitive',
      category: 'color',
      light: { value: '#123456' },
      dark: { value: '#abcdef' },
      sites: [],
    },
  ];
  expect(sampleStyles(doc, graph, warm.selected, tokens, true).style.color).toBe('#abcdef');
  expect(sampleStyles(doc, graph, warm.selected, tokens, false).style.color).toBe('#123456');
});

import {
  compositionFile,
  compositionHtml,
  restoreComposition,
} from '../../packages/overlay/src/react-editor/playground-files.js';

test('save repeated samples and restore against the current catalog including empty compositions', () => {
  const graph: Parameters<typeof sampleStyles>[1] = [
    {
      name: '--accent',
      level: 'primitive',
      category: 'color',
      light: { value: '#123456' },
      dark: { value: '#abcdef' },
      sites: [],
    },
  ];
  const item = {
    doc,
    labels: new Map([['tone', 'large']]),
    tokens: new Map([['color', '--accent']]),
    text: 'Hello',
  };
  const state = {
    active: 1,
    dark: true,
    stacked: true,
    items: [item, { ...item, labels: new Map([['tone', 'small']]) }],
  };
  const { content } = compositionFile(state, [doc], graph);
  expect(content).not.toContain('private sample');
  expect(content).not.toContain('diagnostics');
  const restored = restoreComposition(content, [doc], graph);
  expect(restored).toMatchObject({ active: 1, dark: true, stacked: true });
  expect(restored.items.map((i) => i.labels.get('tone'))).toEqual(['large', 'small']);
  expect(restored.items[0].tokens.get('color')).toBe('--accent');
  expect(
    restoreComposition(compositionFile({ ...state, items: [], active: 0 }, [], []).content, [], [])
      .items,
  ).toEqual([]);
  for (const bad of [
    content.replace('"version":1', '"version":2'),
    content.replace('"large"', '"retired"'),
    content.replace('"active":1', '"active":3'),
    content.replace('"disabled":"false"', '"disabled":"maybe"'),
    content.replace('"props":{', '"props":{"__proto__":true,'),
    content.replace('"name":"Badge"', '"name":"Other"'),
    content.replace('"color":', '"position":'),
    ' '.repeat(524288) + content,
  ])
    expect(() => restoreComposition(bad, [doc], graph)).toThrow();
  expect(() => restoreComposition(content, [doc], [])).toThrow();
  expect(() => restoreComposition(content, [doc, doc], graph)).toThrow();
  expect(() => compositionFile({ ...state, items: Array(13).fill(item) }, [doc], graph)).toThrow();
});

test('standalone composition is inert HTML with static resolved variants and escaped text', () => {
  const state = {
    active: 0,
    stacked: true,
    dark: true,
    items: [
      {
        doc,
        labels: new Map([['tone', 'large']]),
        tokens: new Map<string, string>(),
        text: '</span><script>alert(1)</script>&',
      },
    ],
  };
  const { content } = compositionHtml(state, []);
  expect(content).toContain('flex-direction:column');
  expect(content).toContain('color:blue');
  expect(content).toContain('&lt;script&gt;alert(1)&lt;/script&gt;&amp;');
  expect(content).not.toMatch(/<script|Badge.tsx|private sample/);
});
