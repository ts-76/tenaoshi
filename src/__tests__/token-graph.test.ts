import { expect, test } from 'vite-plus/test';
import { tokenImpact } from '../../packages/overlay/src/react-editor/token-graph.js';

function node(name: string, ref?: string, dark = ref) {
  return {
    name,
    category: 'color' as const,
    level: 'primitive' as const,
    light: { value: '#123456', ref },
    dark: { value: '#abcdef', ref: dark },
    sites: [{ file: name + '.css', line: 2, column: 3 }],
  };
}
test('dependency tree follows the active theme and excludes upstream and sibling sites', () => {
  const graph = [
    node('--p'),
    node('--night'),
    node('--role', '--p', '--night'),
    node('--button', '--role'),
    node('--other', '--p'),
  ];
  const light = tokenImpact(graph, '--p', 'light')!;
  expect(light.root.children.map((c) => c.name)).toEqual(['--role', '--other']);
  expect(light.root.children[0].children[0].path).toBe('--p → --role → --button');
  expect([light.direct, light.indirect, light.dependent]).toEqual([1, 3, 3]);
  const role = tokenImpact(graph, '--role', 'dark')!;
  expect(role.upstream).toEqual(['--night', '--role']);
  expect(role.sites.map((s) => s.file)).toEqual(['--role.css', '--button.css']);
  expect(tokenImpact(graph, '--p', 'dark')!.dependent).toBe(1);
});
test('external references and cycles terminate without double-counting', () => {
  const graph = [
    node('--a', '--b'),
    node('--b', '--a'),
    node('--c', '--b'),
    node('--d', '--external'),
  ];
  const impact = tokenImpact(graph, '--a', 'light')!;
  expect(impact.cycle).toBe('--a');
  expect(impact.sites).toHaveLength(3);
  expect(impact.root.children[0].children.map((c) => c.name)).toEqual(['--c']);
  expect(tokenImpact(graph, '--d', 'dark')!.root.name).toBe('--external');
  expect(tokenImpact([], '', 'light')).toBeUndefined();
});
