import { expect, test } from 'vite-plus/test';
import { annotationJsx } from '../../packages/server/src/annotation-jsx.js';

const source = {
  file: 'App.tsx',
  expectedDigest: 'a',
  content: 'export const App = () => <div><h1>Title</h1><p>Details</p></div>;',
};
const change = (content: string) => annotationJsx(source, { ...source, content });

test('describes only literal text and existing sibling positions', () => {
  expect(
    change(
      source.content.replace(
        '<h1>Title</h1><p>Details</p>',
        '<p>Details</p><h1>News &amp; events</h1>',
      ),
    ),
  ).toMatchObject({
    source: 'App.tsx:1:26',
    self: false,
    items: [
      { index: 1, before: 'Details', after: 'Details' },
      { index: 0, before: 'Title', after: 'News & events' },
    ],
  });
  expect(change(source.content.replace('Title', 'News'))?.items[0].after).toBe('News');
});

test('does not project code, attributes, imports or partial changes', () => {
  const updated = source.content.replace('Title', 'News');
  for (const proposal of [
    'import "./effect";' + updated,
    updated + 'run();',
    updated.replace('News', '{run()}'),
    updated.replace('<h1>', '<h1 onClick={run}>'),
    updated.replace('<p>', '<p {...props}>'),
    updated.replace('News', '<script>run()</script>'),
    updated.replace('News', '<Widget />'),
    updated.replace('News', '<img src="remote" />'),
    updated.replace('News', '{'),
  ])
    expect(change(proposal)).toBeUndefined();
  expect(
    annotationJsx(source, { ...source, content: updated, expectedDigest: 'b' }),
  ).toBeUndefined();
});
