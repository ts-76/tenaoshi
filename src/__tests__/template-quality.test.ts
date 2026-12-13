import { expect, test } from 'vite-plus/test';
import { inspectQuality } from '../../scripts/check-template-quality.mjs';

test('reports exact duplicates only within a single rule and priority', () => {
  const input = `.card {
  display: block;
  display: grid;
  color: red;
  color: red;
  color: red !important;
}
@media (width < 600px) { .card { color:red } }
@scope (.panel) { .card { color:red } }
.card { color:red }`;
  expect(inspectQuality('card.css', input)).toEqual([
    {
      file: 'card.css',
      line: 5,
      column: 3,
      kind: 'duplicate-declaration',
      reason: expect.stringContaining('4:3'),
    },
  ]);
  expect(() => inspectQuality('Card.vue', '<style scoped>.card { color:red }</style>')).toThrow(
    /standalone/,
  );
});

test('locates a repaired paragraph without flagging omitted end tags or inert text', () => {
  const input = `<main>
<p>First<div>Nested</div></p>
<p>Next<div>Separate</div>
<p>Next</p><div>Separate</div>
<!-- <p><div>Example</div></p> -->
<script>const sample = '<p><div>Example</div></p>';</script>
</main>`;
  expect(inspectQuality('index.html', input)).toEqual([
    {
      file: 'index.html',
      line: 2,
      column: 9,
      kind: 'paragraph-repair',
      reason: expect.stringContaining('<div>'),
    },
  ]);
});
