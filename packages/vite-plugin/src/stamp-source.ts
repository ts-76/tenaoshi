// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import { createHash } from 'node:crypto';
import { analyzeAstro } from '@tenaoshi/adapter-astro';
import { relative, resolve } from 'node:path';
import {
  adapterWriteRefusal,
  indexSourceLines,
  isKitServerSource,
  selectSourceAdapter,
  sourceSyntax,
  stampHTMLTemplate,
  type ProjectAdapters,
  type TenaoshiConfig,
} from '@tenaoshi/core';
import { stampJSX } from './stamp-jsx.js';

interface StampContext {
  rootDir: string;
  project: ProjectAdapters;
  config: Pick<TenaoshiConfig, 'sourceAttribute' | 'jsxFramework'>;
}

/** Stamp the original bytes before the host adds any scripts or compiles a component. */
export function stampSource(
  code: string,
  filename: string,
  { rootDir, project, config }: StampContext,
  target: 'module' | 'page',
) {
  const file = resolve(rootDir, filename);
  const syntax = sourceSyntax(file);
  if (!syntax || (target === 'page' && syntax !== 'html')) return null;
  if (syntax === 'html' && project.frameworks.length) return null;
  const selection = selectSourceAdapter(file, code, project, config.jsxFramework);
  if (adapterWriteRefusal(selection, project)) return null;

  // Keep the existing wire formats. Vite JSX has absolute IDs, templates use project IDs.
  const projectFile = relative(rootDir, file).replaceAll('\\', '/');
  if (project.metaFramework === 'sveltekit' && isKitServerSource(projectFile)) return null;
  const { sourceAttribute } = config;
  if (syntax === 'jsx') {
    return {
      syntax,
      adapter: selection.adapter,
      projectFile,
      ...stampJSX(code, file, sourceAttribute),
    };
  }
  if (syntax === 'astro') {
    let page: ReturnType<typeof analyzeAstro>;
    try {
      page = analyzeAstro(code);
    } catch {
      // Leave diagnostics and recovery to Astro when the original is incomplete.
      return null;
    }
    const attributeFile = projectFile.replace(
      /[&"<>\r\n]/g,
      (char) => '&#' + char.charCodeAt(0) + ';',
    );
    const digest = createHash('sha256').update(code).digest('hex');
    const { positionAt } = indexSourceLines(code);
    const parts: string[] = [];
    let cursor = 0;
    for (const { start, name, stamp, attributes } of page.entries) {
      if (
        !stamp ||
        attributes.includes(sourceAttribute) ||
        attributes.includes(sourceAttribute + '-revision')
      )
        continue;
      const { line, column } = positionAt(start);
      const at = start + 1 + name.length;
      parts.push(
        code.slice(cursor, at),
        ` ${sourceAttribute}="${attributeFile}:${line}:${column}" ${sourceAttribute}-revision="${digest}"`,
      );
      cursor = at;
    }
    parts.push(code.slice(cursor));
    return { syntax, projectFile, code: parts.join(''), map: null, page };
  }
  const stamped = stampHTMLTemplate(code, projectFile, sourceAttribute, true);
  return {
    syntax,
    projectFile,
    code: target === 'page' ? stripScaffoldStamps(stamped, sourceAttribute) : stamped,
    map: null,
  };
}

/**
 * Stamp the authored elements of a page, but not <html>, <head> or <body>. Scripts add
 * elements to those at runtime; with a stamp there, each such element would look like
 * an authored one and the editor could not tell the user that it has no source.
 */
function stripScaffoldStamps(stamped: string, attribute: string): string {
  const end = (pattern: RegExp) => {
    const match = pattern.exec(stamped);
    return match ? match.index + match[0].length : 0;
  };
  const scaffold = end(/<body\b[^>]*>/i) || end(/<\/head\s*>/i) || end(/<html\b[^>]*>/i);
  const sourceAttribute = attribute.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const stamp = new RegExp(
    ` ${sourceAttribute}="[^"]*:\\d+:\\d+"(?: ${sourceAttribute}-revision="[a-f0-9]{64}")?`,
    'g',
  );
  return stamped.slice(0, scaffold).replace(stamp, '') + stamped.slice(scaffold);
}
