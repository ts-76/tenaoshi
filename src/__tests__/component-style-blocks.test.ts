import { expect, test } from 'vite-plus/test';
import { componentStyleBlocks } from '../../packages/server/src/component-style-blocks.js';

const css = '\r\n/* 🪴 */ .title { width: 120px; }\r\n';
const markup = '<h1 class="title">🍀見出し</h1>';
const fake = 'const fake = "<style>.title { width: 0 }</style>";';
const vue = '<template>' + markup + '</template>';

test.each([
  ['Page.vue', '<script>' + fake + '</script>' + vue + '<style scoped>'],
  ['Page.vue', vue + '<style lang="css" scoped>'],
  ['Page.svelte', '<script>' + fake + '</script>' + markup + '<style>'],
  ['Page.svelte', markup + '<style lang="css">'],
  ['Page.astro', '---\n' + fake + '\n---\n' + markup + '<style>'],
  ['Page.astro', markup + '<style lang="css">'],
])('%s returns the original UTF-16 body range after %s', (file, prefix) => {
  const source = prefix + css + '</style>';
  expect(componentStyleBlocks(file, source)).toEqual([
    { start: prefix.length, end: prefix.length + css.length, index: 0 },
  ]);
});

test.each([
  ['Page.vue', vue + '<style>.title {width:0}</style>', '<style scoped>', 1],
  ['Page.astro', '<html><head>', '<style>', 0],
] as const)('%s preserves block indexes for repeated selectors', (file, prefix, tag, index) => {
  const block = tag + css + '</style>';
  const source = prefix + block + block + (file.endsWith('.astro') ? '</head></html>' : '');
  const start = prefix.length + tag.length;
  expect(componentStyleBlocks(file, source)).toEqual([
    { start, end: start + css.length, index },
    { start: start + block.length, end: start + block.length + css.length, index: index + 1 },
  ]);
});

test.each([
  ['Page.vue', vue + '<style>'],
  ['Page.vue', vue + '<style scoped module>'],
  ['Page.vue', vue + '<style scoped :lang="preprocessor">'],
  ['Page.vue', vue + '<style scoped src="./outside.css">'],
  ['Page.vue', vue + '<style scoped lang="scss">'],
  ['Page.vue', vue + '<style> </style><style scoped>'],
  ['Page.svelte', markup + '<style global>'],
  ['Page.svelte', markup + '<style lang="less">'],
  ['Page.svelte', markup + '<style src="./outside.css">'],
  ['Page.svelte', markup + '<style>.other{}</style><style>'],
  ['Page.astro', markup + '<style lang="scss">'],
  ['Page.astro', markup + '<style is:global>'],
  ['Page.astro', markup + '<style is:inline>.other{}</style><style>'],
  ['Page.astro', markup + '<style>/* empty */</style><style>'],
  ['Page.astro', markup + '<style define:vars={{color}}>'],
  ['Page.html', markup + '<style>'],
])('%s does not expose an unsupported style in %s', (file, prefix) => {
  expect(componentStyleBlocks(file, prefix + css + '</style>')).toEqual([]);
});

test.each(['Page.vue', 'Page.astro', 'Page.svelte'])('%s refuses an unterminated style', (file) => {
  const prefix = file.endsWith('.vue') ? vue + '<style scoped>' : markup + '<style>';
  expect(componentStyleBlocks(file, prefix + css)).toEqual([]);
});
