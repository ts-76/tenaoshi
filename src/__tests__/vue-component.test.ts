import { expect, test } from 'vite-plus/test';
import { parse } from '@babel/parser';
import { componentCatalog } from '../../packages/token-discovery/src/components.js';
import { vueComponent } from '../../packages/token-discovery/src/vue-component.js';

function emit(code: string) {
  const doc = componentCatalog([{ file: 'private/Badge.tsx', code }]).components[0];
  const source = vueComponent(doc);
  parse(source, { sourceType: 'module' });
  expect(source).not.toContain('private/');
  return source;
}

test('emits Vue render functions with typed choices, CSS units, attrs and slotted content', () => {
  const source = emit(
    `export function Badge({tone,...props}){const colors={good:"green",bad:"red"};return <span className="badge" style={{padding:8,color:colors[tone]}} {...props}/>} ; sideEffect();`,
  );
  expect(source).toContain('export default defineComponent(');
  expect(source).toContain('slots.default?.()');
  expect(source).toContain('mergeProps(');
  expect(source).toContain('"tone": { type: String, required: true');
  expect(source).toContain('"8px"');
  expect(source).toContain('class: "badge"');
  expect(source).not.toContain('sideEffect');
});

test('keeps quoted markup and template syntax inert in the generated module', () => {
  const value = '</script>"${1+2}`';
  const source = emit(
    'export const Badge=props=><span className={' + JSON.stringify(value) + '} {...props}/>;',
  );
  expect(source).not.toContain('</script>');
  expect(source).toContain('\\u003c/script>');
});
