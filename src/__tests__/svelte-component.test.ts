import { execFileSync } from 'node:child_process';
import { compile } from 'svelte/compiler';
import { expect, test } from 'vite-plus/test';
import { componentCatalog } from '../../packages/token-discovery/src/components.js';
import { svelteComponent } from '../../packages/token-discovery/src/svelte-component.js';

function generate(code: string) {
  const doc = componentCatalog([{ file: 'Badge.tsx', code }]).components[0];
  return svelteComponent(doc);
}

test('Svelte wrapper compiles for browser and server and passes named variants, children and native props', () => {
  const source = generate(
    'export function Badge({tone,...props}){const colors={good:"green",bad:"red"};return <span className="badge" style={{color:colors[tone],paddingTop:8,fontWeight:700}} {...props}/>;}',
  );
  compile(source, { generate: 'client' });
  const { js } = compile(source, { generate: 'server', filename: 'Badge.svelte' });
  const html = execFileSync(process.execPath, ['--input-type=module'], {
    encoding: 'utf8',
    input:
      js.code +
      `
 import { render } from 'svelte/server';
 import { createRawSnippet } from 'svelte';
 const children=createRawSnippet(()=>({render:()=>'<strong>Sample</strong>'}));
 console.log(render(Badge,{props:{tone:'good',class:'more',title:'demo',children}}).body);
 `,
  });
  expect(html).toContain('class="badge more"');
  expect(html).toContain('title="demo"');
  expect(html).toContain('<strong>Sample</strong>');
  expect(html).toMatch(/color:\s*green/);
  expect(html).toMatch(/padding-top:\s*8px/);
  expect(html).toMatch(/font-weight:\s*700(?!px)/);
  expect(html).not.toContain('tone=');
});
test('Svelte strings cannot close the script or inject template expressions', () => {
  const source = generate(
    'export const Badge=props=><span className={"</ScRiPt><img src=x> {secret()}"} {...props}/>;',
  );
  expect(source.match(/<\/script>/gi)).toHaveLength(1);
  expect(source).not.toContain('<img');
  compile(source, { generate: 'client' });
});
