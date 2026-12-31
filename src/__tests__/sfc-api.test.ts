import { expect, test } from 'vite-plus/test';
import {
  componentCatalog,
  componentCompatibility,
  componentSnapshot,
  compareComponentSnapshots,
} from '../../packages/token-discovery/src/index.js';

test('Vue setup macros provide typed variant contracts and static kebab-case usage', () => {
  const catalog = componentCatalog([
    {
      file: 'MyButton.vue',
      code: `<script setup lang="ts">
 type Tone='danger'|'quiet';
 interface Props { buttonTone: Tone; disabled?: boolean }
 const props=withDefaults(defineProps<Props>(),{disabled:false})
 </script><template><button/></template>`,
    },
    {
      file: 'Page.vue',
      code: `<script setup>import MyButton from './MyButton.vue'</script>
 <template><my-button button-tone="danger" class="cta"/><MyButton :button-tone="state"/><MyButton button-tone="invalid"/><MyButton v-bind="options"/></template>`,
    },
  ]);
  expect(catalog.skipped).toBe(0);
  expect(catalog.components[0]).toMatchObject({
    name: 'MyButton',
    exportName: 'default',
    api: {
      closed: true,
      limited: true,
      props: [
        { name: 'buttonTone', required: true, values: ['danger', 'quiet'], uses: 3 },
        { name: 'disabled', primitive: 'boolean', required: false },
      ],
      diagnostics: [{ kind: 'invalid-variant', value: 'invalid' }],
      variantUses: [{ choices: [0] }],
    },
  });
  expect(componentSnapshot(catalog).components[0].props).toHaveLength(2);
});

test('Svelte instance script export let distinguishes optional defaults and ignores module declarations', () => {
  const catalog = componentCatalog([
    {
      file: 'Badge.svelte',
      code: `<script context="module">export let privateKey="secret"</script>
 <script lang="ts">export let label:string, tone:'cool'|'warm'='cool';</script><span/>`,
    },
    {
      file: 'View.svelte',
      code: `<script>import Badge from './Badge.svelte'</script><Badge tone="warm" label="x"/><Badge tone={state}/><Badge {...props}/>`,
    },
  ]);
  expect(catalog.components[0].api).toMatchObject({
    closed: true,
    props: [
      { name: 'label', required: true, primitive: 'string' },
      { name: 'tone', required: false, values: ['cool', 'warm'], uses: 2 },
    ],
    diagnostics: [],
    variantUses: [{ choices: [1] }],
  });
  expect(JSON.stringify(componentSnapshot(catalog))).not.toMatch(/privateKey|secret/);
});

test('typed Svelte runes can be compared across versions', () => {
  const snapshot = (tone: string) =>
    componentSnapshot(
      componentCatalog([
        {
          file: 'Chip.svelte',
          code:
            '<script lang="ts">type Props={tone:' +
            tone +
            ',size?:number};let {tone,size=2}:Props=$props()</script><span/>',
        },
      ]),
    );
  expect(compareComponentSnapshots(snapshot('"cool"|"warm"'), snapshot('"cool"'))).toMatchObject([
    { reason: 'removed-variant', prop: 'tone', values: ['warm'] },
  ]);
});

test('unresolved declarations remain partial and nested calls are ignored', () => {
  const catalog = componentCatalog([
    {
      file: 'Unknown.vue',
      code: '<script setup lang="ts">import type { Props } from "./x";defineProps<Props>()</script>',
    },
    { file: 'Open.svelte', code: '<script>let { tone="private" }=$props()</script>' },
    {
      file: 'Nested.vue',
      code: '<script setup>function test(){defineProps({label:String})}</script>',
    },
  ]);
  expect(componentSnapshot(catalog).components).toMatchObject([
    { file: 'Nested.vue', props: null },
    { file: 'Open.svelte', props: null },
    { file: 'Unknown.vue', props: null },
  ]);
});

test('Vue runtime props keep constructor types and reject dynamic contracts', () => {
  const scan = (declaration: string) =>
    componentSnapshot(
      componentCatalog([
        {
          file: 'Card.vue',
          code: '<script setup>const p=defineProps(' + declaration + ')</script>',
        },
      ]),
    ).components[0].props;
  expect(
    scan('{name:{type:String,required:true},open:Boolean,count:{type:Number,default:factory()}}'),
  ).toMatchObject([
    { name: 'count', type: 'number', required: false },
    { name: 'name', type: 'string', required: true },
    { name: 'open', type: 'boolean', required: false },
  ]);
  expect(scan('["title"]')).toMatchObject([{ name: 'title', type: 'unknown' }]);
  expect(scan('{...shared, label:String}')).toBeNull();
  expect(scan('{name:{required:condition}}')).toBeNull();
});

test.each([
  [
    'Button.vue',
    '<script setup>defineProps({text:{type:String,required:true}})</script>',
    '<template><button/></template>',
    '<script>export default {props: shared}</script>',
  ],
  [
    'Button.svelte',
    '<script>export let text</script>',
    '<button/>',
    '<script>let text; export { text }</script>',
  ],
])(
  '%s keeps the default binding when its last prop is removed',
  (file, declaration, markup, dynamic) => {
    const snapshot = (script: string) =>
      componentSnapshot(componentCatalog([{ file, code: script + markup }]));
    const previous = snapshot(declaration);
    const current = snapshot('');
    expect(current.components).toEqual([{ file, component: 'default', props: [] }]);
    expect(componentCompatibility(previous, current)).toEqual({
      changes: [{ file, component: 'default', reason: 'removed-prop', prop: 'text' }],
      uncheckedProps: 0,
    });
    expect(compareComponentSnapshots(current, previous)).toEqual([
      { file, component: 'default', reason: 'required-prop', prop: 'text' },
    ]);
    expect(componentCompatibility(previous, snapshot(dynamic))).toEqual({
      changes: [],
      uncheckedProps: 1,
    });
    expect(compareComponentSnapshots(previous, componentSnapshot(componentCatalog([])))).toEqual([
      { file, component: 'default', reason: 'removed-export' },
    ]);
  },
);
