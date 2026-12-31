import { expect, test } from 'vite-plus/test';
import { componentCatalog } from '../../packages/token-discovery/src/components.js';
import { standardizeComponents } from '../../packages/token-discovery/src/standardize.js';

const scan = (code: string) => componentCatalog([{ file: 'Cards.tsx', code }]);
test('compare style and prop variants without mutating source contracts', () => {
  const catalog = scan(`
 export function Compact({tone}:{tone:'dark'|'light'; size?:number}) {
   return <button className="chip" style={{padding:4}}>{tone}</button>
 }
 export function Large({tone}:{tone?:'brand'|'light'}) {
   return <button className="chip" style={{padding:8}}>{tone}</button>
 }
 const example=<Compact tone="dark" />`);
  const before = structuredClone(catalog);
  expect(standardizeComponents(catalog)).toMatchObject({
    limited: false,
    candidates: [
      {
        left: { name: 'Compact', uses: 1 },
        right: { name: 'Large', uses: 0 },
        commonProps: ['tone'],
        sharedStyles: ['className'],
        identicalBody: false,
        partialApi: false,
        propDifferences: [
          {
            name: 'tone',
            left: { required: true, values: ['dark', 'light'] },
            right: { required: false, values: ['brand', 'light'] },
          },
          { name: 'size', left: { required: false } },
        ],
        styleDifferences: [
          { name: 'padding', left: { values: [{ value: 4 }] }, right: { values: [{ value: 8 }] } },
        ],
      },
    ],
  });
  expect(catalog).toEqual(before);
});
test('do not recommend different root elements or one generic shared property alone', () => {
  const catalog = scan(`
 function A({children}) {return <button style={{padding:4}}>{children}</button>}
 function B({children}) {return <button style={{padding:4}}>OK {children}</button>}
 function C() {return <a className="button">Click</a>}
 function D() {return <button className="button">Click</button>}
 function E() {return <div className="">First</div>}
 function F() {return <div className="">Second</div>}`);
  expect(standardizeComponents(catalog).candidates).toEqual([]);
});
test('exact duplicates rank first and partial input is marked', () => {
  const catalog = scan(`
 function A() {return <button className="button">A</button>}
 function B() {return <button className="button">B</button>}
 function C() {return <span>OK</span>}
 function D() {return <span>OK</span>}`);
  expect(standardizeComponents({ ...catalog, skipped: 1 })).toMatchObject({
    limited: true,
    candidates: [
      { identicalBody: true, partialApi: true, left: { name: 'C' }, right: { name: 'D' } },
      { identicalBody: false, left: { name: 'A' }, right: { name: 'B' } },
    ],
  });
});
test('bound the number of returned pairs', () => {
  const catalog = scan(
    Array.from({ length: 12 }, (_, i) => 'function Card' + i + '(){return <span>OK</span>}').join(
      '\n',
    ),
  );
  const result = standardizeComponents(catalog);
  expect(result.candidates).toHaveLength(50);
  expect(result.limited).toBe(true);
});
