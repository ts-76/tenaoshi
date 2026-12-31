// Compiled against the distributed declarations by scripts/typecheck.mjs.
import {
  buildComponentTree,
  detectProjectMeta,
  type ComponentTreeNode,
  type FrameworkId,
  type MetaFrameworkId,
  type ProjectMeta,
} from 'tenaoshi';
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';

type LegacyProject = {
  framework: 'react' | 'vue' | 'svelte' | 'astro' | 'html' | 'unknown';
  metaFramework: 'next' | 'nuxt' | 'astro' | 'none';
  srcDir: string;
};

export function legacyConsumer(
  root: string,
  existing: LegacyProject,
  framework: FrameworkId,
  metaFramework: MetaFrameworkId,
) {
  const meta: ProjectMeta = existing;
  const detected: LegacyProject = detectProjectMeta(root);
  const summary: LegacyProject = { ...meta, framework, metaFramework };
  const tree: ComponentTreeNode[] = buildComponentTree('<p>Hello</p>', 'Card.jsx', {});
  return { detected, summary, tree, plugin: tenaoshiSourceStamping({ editor: false }) };
}
