import { parse } from '@babel/parser';
import traverse from '@babel/traverse';
import { expect, test } from 'vite-plus/test';
import { readClassExpression } from '../../packages/ast-writer/src/class-expression.js';
import { resolveExternalCva, type CvaSource } from '../../packages/ast-writer/src/cva-resolver.js';

function source(file: string, code: string): CvaSource {
  const ast = parse(code, { sourceType: 'module' });
  let result: CvaSource | undefined;
  traverse(ast, {
    Program(path) {
      result = { file, program: path.node, scope: path.scope };
      path.stop();
    },
  });
  if (!result) throw new Error('Missing program scope');
  return result;
}

test('reads classes from an aliased named cva export through an explicit re-export', () => {
  const component = source(
    'component.ts',
    'import { button as imported } from "./barrel"; const styles = imported; styles();',
  );
  const barrel = source('barrel.ts', 'export { definition as button } from "./styles";');
  const styles = source(
    'styles.ts',
    'import { cva as recipe } from "class-variance-authority"; export const definition = recipe("p-2", {variants:{size:{sm:"h-8"}}});',
  );
  const load = (_file: string, specifier: string) =>
    new Map([
      ['./barrel', barrel],
      ['./styles', styles],
    ]).get(specifier);
  const statement = component.program.body.at(-1);
  if (statement?.type !== 'ExpressionStatement') throw new Error('Missing call');
  const { pieces } = readClassExpression(statement.expression, component.scope, (name, scope) =>
    resolveExternalCva(name, scope, component.file, load),
  );
  expect(
    pieces.map(({ tokens, lockedBy, externalCva }) => ({
      classes: tokens.map(({ name }) => name),
      lockedBy,
      file: externalCva?.file,
      chain: externalCva?.chainFiles,
    })),
  ).toEqual([
    { classes: ['p-2'], lockedBy: 'styles', file: 'styles.ts', chain: ['barrel.ts', 'styles.ts'] },
    { classes: ['h-8'], lockedBy: 'styles', file: 'styles.ts', chain: ['barrel.ts', 'styles.ts'] },
  ]);
});

test('rejects dynamic, duplicate, and lookalike definitions', () => {
  const component = source('component.ts', 'import { styles } from "./styles";');
  for (const definition of [
    'cva("p-2", {...config})',
    'cva("p-2", {variants:{size:{sm:"h-8", sm:"h-6"}}})',
    'cva(getClasses())',
    'pretend("p-2")',
  ]) {
    const styles = source(
      'styles.ts',
      'import { cva } from "class-variance-authority"; export const styles = ' + definition + ';',
    );
    expect(
      resolveExternalCva('styles', component.scope, component.file, () => styles),
    ).toBeUndefined();
  }
});

test('resolves a default export without following a cyclic re-export', () => {
  const component = source('component.ts', 'import styles from "./barrel";');
  const barrel = source('barrel.ts', 'export { default } from "./styles";');
  const styles = source(
    'styles.ts',
    'import { cva as recipe } from "class-variance-authority"; export default recipe("p-2");',
  );
  const cyclic = source('styles.ts', 'export { default } from "./barrel";');
  const resolve = (definition: CvaSource) =>
    resolveExternalCva('styles', component.scope, component.file, (_file, specifier) =>
      specifier === './barrel' ? barrel : definition,
    );
  expect(resolve(styles)?.chainFiles).toEqual(['barrel.ts', 'styles.ts']);
  expect(resolve(cyclic)).toBeUndefined();
});
