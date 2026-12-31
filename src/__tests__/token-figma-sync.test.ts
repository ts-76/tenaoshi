import { test, expect } from 'vite-plus/test';
import {
  figmaSyncPlan,
  organizeTokens,
  exportTokens,
} from '../../packages/token-discovery/src/index.js';
const plan = organizeTokens([{ file: 'a.css', css: '.a{padding:8px;gap:16px}' }]);
const local = JSON.parse(
  exportTokens(
    plan,
    [
      { id: 's', name: '--space', level: 'primitive', light: 'spacing:8px', dark: 'spacing:16px' },
      { id: 'a', name: '--gap', level: 'semantic', light: 's' },
    ],
    'figma',
  )[0].content,
);
const collection = {
  id: 'c',
  name: 'Tenaoshi',
  modes: [
    { modeId: '1', name: 'Light' },
    { modeId: '2', name: 'Dark' },
  ],
};
const alias = { type: 'VARIABLE_ALIAS', id: 'v1' };
const remote = {
  meta: {
    variableCollections: { c: collection },
    variables: {
      v1: {
        id: 'v1',
        name: 'primitive/space',
        resolvedType: 'FLOAT',
        variableCollectionId: 'c',
        valuesByMode: { 1: 8, 2: 16 },
      },
      v2: {
        id: 'v2',
        name: 'semantic/gap',
        resolvedType: 'FLOAT',
        variableCollectionId: 'c',
        valuesByMode: { 1: alias, 2: alias },
      },
    },
  },
};
test('creates two modes, resolves temporary aliases and emits no actions on repeat', () => {
  const first = figmaSyncPlan(local, { meta: { variableCollections: {}, variables: {} } });
  expect(first.changes).toHaveLength(4);
  expect(first.payload.variableCollections[0].initialModeId).toBe(
    first.payload.variableModes[0].id,
  );
  expect(first.payload.variableModeValues[2].value).toEqual({
    type: 'VARIABLE_ALIAS',
    id: first.payload.variables[0].id,
  });
  expect(figmaSyncPlan(local, remote).payload).toEqual({
    variables: [],
    variableModes: [],
    variableCollections: [],
    variableModeValues: [],
  });
});
test('updates only changed values and refuses ambiguous modes, type conflicts and unknown aliases', () => {
  const r = structuredClone(remote);
  r.meta.variables.v1.valuesByMode[2] = 12;
  expect(figmaSyncPlan(local, r).changes).toEqual([
    { name: 'primitive/space', mode: 'dark', before: 12, after: 16 },
  ]);
  r.meta.variables.v1.resolvedType = 'STRING';
  expect(() => figmaSyncPlan(local, r)).toThrow(/conflict/);
  r.meta.variableCollections.c.modes[0].name = 'Dark';
  expect(() => figmaSyncPlan(local, r)).toThrow(/unique/);
  const invalid = structuredClone(local);
  invalid.variables[1].valuesByMode.dark.id = '--absent';
  expect(() => figmaSyncPlan(invalid, remote)).toThrow(/alias/);
});
