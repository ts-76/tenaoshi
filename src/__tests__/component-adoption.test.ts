import { expect, test } from 'vite-plus/test';
import { componentCatalog, componentAdoption } from '../../packages/token-discovery/src/index.js';
const button = { file: 'Button.tsx', code: 'export const Button=()=> <button className="cta" />' };
test('compare JSX references and matching native elements without counting definitions, tests, stories or dynamic styles', () => {
  const code =
    'import {Button as B} from "./Button"; const App=()=> <><B/><B/>\n<button className="cta"/><button className={x}/><button {...p} className="cta"/><button className="cta" style={{color:x}}/><a className="cta"/></>';
  const catalog = componentCatalog([
    button,
    ...['App.tsx', 'Button.test.tsx', 'Button.stories.tsx', 'Button.spec.jsx'].map((file) => ({
      file,
      code,
    })),
  ]);
  expect(componentAdoption(catalog)).toEqual({
    components: 1,
    uses: 2,
    candidates: 1,
    percent: 67,
    limited: false,
  });
  expect(catalog.components.find((c) => c.name === 'Button')?.adoption?.candidates).toEqual([
    { file: 'App.tsx', line: 2, column: 1 },
  ]);
});
test('correlate fields using the same variant axis and skip partial dynamic roots', () => {
  const catalog = componentCatalog([
    {
      file: 'Theme.tsx',
      code: `
 export function Box({size,...props}){const sizes={sm:4,lg:8};const gaps={sm:1,lg:2};return <div style={{padding:sizes[size],gap:gaps[size]}} {...props}/>}
 const Other=()=> <div style={{padding:4,gap:getGap()}}/>;
 const Page=()=> <><div style={{gap:1,padding:4}}/><div style={{padding:4,gap:2}}/><div style={{padding:4}}/></>;
 `,
    },
  ]);
  expect(componentAdoption(catalog)).toMatchObject({
    components: 1,
    uses: 0,
    candidates: 1,
    percent: 0,
  });
});
test('withhold percentage for an empty denominator and ambiguous candidates', () => {
  const catalog = componentCatalog([
    button,
    {
      file: 'Copy.jsx',
      code: 'const Copy=()=> <button className="cta"/>; const Page=()=> <><button className="cta"/></>',
    },
  ]);
  expect(componentAdoption(catalog)).toMatchObject({ components: 2, candidates: 0, percent: null });
});
test('mark capped and incomplete scans without extrapolating usage', () => {
  for (const code of [
    'const Bad=(',
    'const Demo=()=> <>' + '<button className="cta"/>'.repeat(102) + '</>',
  ]) {
    const catalog = componentCatalog([button, { file: 'Demo.jsx', code }]);
    expect(componentAdoption(catalog)).toMatchObject({ limited: true, percent: null });
    expect(catalog.components[0].adoption?.percent).toBeNull();
  }
});

import {
  designSystemReport,
  recordTokenSnapshot,
  organizeTokens,
  summarizeTokens,
} from '../../packages/token-discovery/src/index.js';
import { tokenHistory } from '../../packages/server/src/token-draft.js';
test('limited, empty and legacy adoption do not create false zeroes or percentage deltas', () => {
  const summary = summarizeTokens([], organizeTokens([]), []);
  const catalog = componentCatalog([]);
  const old = recordTokenSnapshot([], summary, []);
  expect(tokenHistory.parse(old)).toEqual(old);
  const next = recordTokenSnapshot(old, summary, [], new Date(), {
    uses: 1,
    candidates: 1,
    limited: false,
  });
  expect(designSystemReport(summary, catalog, next).content).toContain(
    'Estimated component adoption</th><td>—</td><td>50%</td><td>—</td>',
  );
  const newer = recordTokenSnapshot(next, summary, [], new Date(), {
    uses: 1,
    candidates: 0,
    limited: false,
  });
  expect(designSystemReport(summary, catalog, newer.slice(1)).content).toContain(
    'Estimated component adoption</th><td>50%</td><td>100%</td><td>+50 pp</td>',
  );
  const limited = recordTokenSnapshot(newer, summary, [], new Date(), {
    uses: 1,
    candidates: 2,
    limited: true,
  });
  expect(limited.at(-1)?.adoption).toBeNull();
  expect(tokenHistory.parse(limited)).toEqual(limited);
  expect(
    recordTokenSnapshot(limited, summary, [], new Date(), {
      uses: 0,
      candidates: 0,
      limited: false,
    }),
  ).toBe(limited);
});

test('a scope change records the same counts without inferring a percentage trend', () => {
  const summary = summarizeTokens([], organizeTokens([]), []);
  const counts = { uses: 1, candidates: 1, limited: false };
  const old = recordTokenSnapshot([], summary, [], new Date(), counts);
  const history = recordTokenSnapshot(old, summary, [], new Date(), { ...counts, templates: true });
  expect(tokenHistory.parse(history)).toHaveLength(2);
  expect(designSystemReport(summary, componentCatalog([]), history).content).toContain(
    'Estimated component adoption</th><td>50%</td><td>50%</td><td>—</td>',
  );
});
