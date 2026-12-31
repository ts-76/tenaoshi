import { expect, test } from 'vite-plus/test';
import {
  componentCatalog,
  componentAdoption,
  planComponentMigration,
} from '../../packages/token-discovery/src/index.js';
const component = '<button class="cta" style="color:red">Go</button>';
function sfc(ext: string, name: string, body: string, imports = '') {
  return {
    file: name + '.' + ext,
    code:
      ext === 'vue'
        ? '<script setup>' + imports + '</script><template>' + body + '</template>'
        : '<script>' + imports + '</script>' + body,
  };
}
for (const ext of ['vue', 'svelte']) {
  test(ext + ' separates native candidates and imported references, without JSX migration', () => {
    const imported = 'import ActionButton from "./ActionButton.' + ext + '"';
    const body =
      '<section><ActionButton/>\n' +
      component +
      '<button class="cta"/><button style="color:red" class="cta" ' +
      (ext === 'vue' ? ':class="state"' : 'class:hot={state}') +
      '/></section>';
    const sources = [
      sfc(ext, 'ActionButton', component),
      sfc(ext, 'Page', body, imported),
      sfc(ext, 'Page.test', body, imported),
      sfc(ext, 'stories/Other', body, imported),
    ];
    const catalog = componentCatalog(sources);
    expect(componentAdoption(catalog)).toMatchObject({
      uses: 1,
      candidates: 1,
      percent: 50,
      templates: true,
    });
    const doc = catalog.components.find((d) => d.name === 'ActionButton')!;
    expect(doc.adoption?.candidates).toEqual([{ file: 'Page.' + ext, line: 2, column: 1 }]);
    expect(() =>
      planComponentMigration(sources, {
        file: doc.file,
        name: doc.name,
        sites: doc.adoption!.candidates,
      }),
    ).toThrow(/Only transparent JSX/);
  });
  test(ext + ' skips ambiguous, dynamic, spread, and unstyled candidates', () => {
    const definition = sfc(ext, 'Action', component);
    const other = sfc(ext, 'Other', component);
    const page = sfc(ext, 'Page', '<main>' + component + '</main>');
    expect(componentAdoption(componentCatalog([definition, other, page]))).toMatchObject({
      uses: 0,
      candidates: 0,
      percent: null,
    });
    const dynamic = [
      '<button class="cta" style="color:red" {...props}/>',
      '<button class="cta" style="color:red" v-bind="props"/>',
      '<button class="cta" style="color:red" class="other"/>',
      '<button class="cta" style="color:{value}"/>',
      '<button/>',
    ];
    expect(
      componentAdoption(
        componentCatalog([definition, sfc(ext, 'Page', '<main>' + dynamic.join('') + '</main>')]),
      ),
    ).toMatchObject({ uses: 0, candidates: 0, percent: null });
  });
}
test('framework-local matching distinguishes Vue kebab-case references from native elements', () => {
  const catalog = componentCatalog([
    sfc('vue', 'ActionButton', component),
    sfc('svelte', 'ActionButton', component),
    sfc(
      'vue',
      'Page',
      '<main><action-button/>' + component + '</main>',
      'import ActionButton from "./ActionButton.vue"',
    ),
    sfc(
      'svelte',
      'Page',
      '<main><ActionButton/></main>',
      'import ActionButton from "./ActionButton.svelte"',
    ),
    {
      file: 'Button.tsx',
      code: 'export function Button(){return <button className="cta" style={{color:"red"}}/>}',
    },
    sfc(
      'vue',
      'Other',
      '<main>' + component + '</main>',
      'import Button from "./ActionButton.vue"',
    ),
  ]);
  expect(componentAdoption(catalog)).toMatchObject({
    components: 3,
    uses: 2,
    candidates: 2,
    percent: 50,
    templates: true,
  });
  expect(catalog.components.find((d) => d.file === 'ActionButton.svelte')?.adoption?.percent).toBe(
    100,
  );
});

test('Vue documentation blocks are outside the rendered template', () => {
  const source = sfc('vue', 'Page', '<main/>', 'import Action from "./Action.vue"');
  source.code += '<docs><Action/>' + component + '</docs>';
  const catalog = componentCatalog([sfc('vue', 'Action', component), source]);
  expect(componentAdoption(catalog)).toEqual({
    uses: 0,
    candidates: 0,
    components: 1,
    limited: false,
    percent: null,
  });
});
