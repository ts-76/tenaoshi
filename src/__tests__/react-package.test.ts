import { expect, test } from 'vite-plus/test';
import {
  generateReactPackage,
  prepareReactPackage,
  organizeTokens,
  buildTheme,
} from '../../packages/token-discovery/src/index.js';

const plan = organizeTokens([]);
const tokens = buildTheme(plan, [], '#123456');
const badge =
  'export function Badge({tone, ...props}){const colors={good:"green",bad:"red"};return <span {...props} style={{color:colors[tone]}}/>}';
const generate = (code: string) =>
  generateReactPackage(plan, tokens, [{ file: 'Badge.tsx', code }]);
test('build a typed React package from public wrappers and static variants only', () => {
  const files = generate(
    badge +
      '; globalThis.secret(); export function Page(){return <Badge tone="good">private</Badge>}',
  );
  const get = (name: string) => files.find((f) => f.name === name)!.content;
  expect(get('index.js')).toContain('export function Badge');
  expect(get('index.js')).not.toMatch(/secret|private|Page/);
  expect(get('index.d.ts')).toContain('"bad" | "good"');
  expect(get('README.md')).toContain('Components omitted: 1');
  expect(JSON.parse(get('package.json'))).toMatchObject({
    private: true,
    peerDependencies: { react: '>=18' },
    exports: { './tokens': { types: './tokens.d.ts' } },
  });
  expect(get('tokens.js')).toContain('export const light');
});
test('omit dynamic behavior, unsafe style values and ambiguous component names', () => {
  for (const code of [
    badge.replace('export ', ''),
    badge.replace('<span', '<Widget'),
    badge.replace('return', 'sideEffect();return'),
    badge.replace('...props} style', '...props} role="status" style'),
    badge.replace('colors[tone]', 'getColor(tone)'),
    badge.replace('"red"', '"url(https://example.test)"'),
    badge.replace('color:colors[tone]', 'color:colors[tone],...other'),
    badge.replace('/>', '>fixed</span>'),
  ])
    expect(() => generate(code)).toThrow();
  expect(() =>
    generateReactPackage(
      plan,
      tokens,
      ['a', 'b'].map((file) => ({ file: file + '.tsx', code: badge })),
    ),
  ).toThrow();
  expect(() => generateReactPackage({ ...plan, limited: true }, tokens, [])).toThrow();
});

test('review eligibility and warn about dependencies without adding them to the archive', () => {
  const code =
    badge +
    '; export const Chip=props=><span className="chip" style={{ color:"var(--outside)" }} {...props}/>; export function Page(){return <Badge tone="good"/>} function Secret(){return <i/>}';
  const sources = [{ file: 'private.tsx', code }];
  const { review, files } = prepareReactPackage(plan, tokens, sources, { components: ['Badge'] });
  expect(review.eligible).toContainEqual({
    name: 'Chip',
    file: 'private.tsx',
    classes: true,
    variables: ['--outside'],
  });
  expect(review.omitted).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: 'Page', reason: 'element', dependencies: ['Badge'] }),
      expect.objectContaining({ name: 'Secret', reason: 'private' }),
    ]),
  );
  expect(JSON.stringify(files)).not.toMatch(/private\.tsx|Chip|outside|Secret/);
  for (const name of ['index.js', 'index.d.ts', 'README.md'])
    expect(files.find((f) => f.name === name)?.content).toContain('Badge');
  expect(generateReactPackage(plan, tokens, sources, { components: ['Badge'] })).toEqual(files);
  expect(prepareReactPackage(plan, tokens, sources, { components: [] }).files).toEqual([]);
  for (const components of [[], ['Page'], ['Badge', 'Badge'], ['Unknown']])
    expect(() => generateReactPackage(plan, tokens, sources, { components })).toThrow();
});

test('review omitted components even when no supported components remain', () => {
  const sources = [{ file: 'App.tsx', code: badge.replace('return', 'sideEffect();return') }];
  expect(prepareReactPackage(plan, tokens, sources)).toMatchObject({
    files: [],
    review: { eligible: [], omitted: [{ name: 'Badge', reason: 'behavior' }] },
  });
});
