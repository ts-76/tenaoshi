// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
/**
 * @tenaoshi/babel-plugin — JSX source stamping.
 * Injects data-gl-source="path:line:col" onto every JSX element at dev build time.
 */

import { createHash } from 'node:crypto';
import type { PluginObj } from '@babel/core';

export default function tenaoshiSourceStampingPlugin(babel: any): PluginObj {
  const t = babel.types;
  const revisions = new WeakMap<object, string>();

  return {
    name: 'tenaoshi-source-stamping',
    visitor: {
      JSXOpeningElement(path, state) {
        const loc = path.node.loc;
        if (!loc) return;

        const filename = (state as any).filename ?? 'unknown';
        const absolutePath = filename.replace(/\\/g, '/');
        const sourceVal = `${absolutePath}:${loc.start.line}:${loc.start.column + 1}`;

        const sourceAttr = (state.opts as any)?.sourceAttribute ?? 'data-gl-source';
        // Check if already has data-gl-source
        const hasSourceAttr = path.node.attributes.some(
          (attr: any) =>
            attr.type === 'JSXAttribute' &&
            (attr.name.name === sourceAttr || attr.name.name === sourceAttr + '-revision'),
        );

        if (!hasSourceAttr) {
          const attr = t.jsxAttribute(t.jsxIdentifier(sourceAttr), t.stringLiteral(sourceVal));
          path.node.attributes.push(attr);
          let revision = revisions.get(state.file);
          if (!revision) {
            revision = createHash('sha256').update(state.file.code).digest('hex');
            revisions.set(state.file, revision);
          }
          path.node.attributes.push(
            t.jsxAttribute(t.jsxIdentifier(sourceAttr + '-revision'), t.stringLiteral(revision)),
          );
        }
      },
    },
  };
}
