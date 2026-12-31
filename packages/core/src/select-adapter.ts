import { parse } from '@babel/parser';
import parseDOM from 'html-dom-parser';
import type { ProjectAdapters } from './detect.js';
import {
  sourceSyntax,
  sourceAdapters,
  type JsxFramework,
  type SourceAdapterId,
} from './source-adapters.js';

export type AdapterSelection =
  | {
      adapter: SourceAdapterId | 'jsx';
      reason: 'extension' | 'pragma' | 'explicit' | 'config' | 'dependency' | 'syntax-only';
    }
  | {
      adapter: null;
      reason:
        | 'unknown-extension'
        | 'mount-page'
        | 'ambiguous-jsx'
        | 'unsupported-jsx'
        | 'invalid-config';
    };

// Inspect actual markup, ignoring comments, script text and the document scaffold.
// A script-driven shell is not authored HTML, even with an unfamiliar framework.
function isMountPage(code: string) {
  const pending = [...parseDOM(code)];
  let script = false;
  let authored = false;
  let mountTarget = false;
  while (pending.length) {
    const node = pending.pop()!;
    if (node.type === 'script') {
      const type = node.attribs.type?.trim().toLowerCase();
      if (!type || type === 'module' || /(?:java|ecma)script/.test(type)) script = true;
      continue;
    }
    if (node.type !== 'tag') continue;
    for (const child of node.children) {
      if (child.type === 'script' || (node.name !== 'head' && child.type === 'tag'))
        pending.push(child);
    }
    if (['html', 'head', 'body', 'noscript'].includes(node.name)) continue;
    // Empty form controls with IDs are authored content, not application roots.
    const container = ['div', 'main', 'section'].includes(node.name);
    const empty = node.children.every(
      (child) => child.type === 'comment' || (child.type === 'text' && !child.data.trim()),
    );
    if (
      (container &&
        node.attribs.id &&
        (empty || /^(?:app|root|__next|__nuxt)$/i.test(node.attribs.id))) ||
      (empty && node.name.includes('-'))
    ) {
      mountTarget = true;
    } else authored = true;
  }
  return script && (mountTarget || !authored);
}

function jsxPragmas(code: string) {
  const sources = new Set<string>();
  if (code.includes('@jsxImportSource')) {
    // Only the file header may select a writer. Ignore strings and comments inside JSX.
    const { program } = parse(code, { sourceType: 'unambiguous', plugins: ['jsx', 'typescript'] });
    const first = program.directives[0] ?? program.body[0];
    for (const comment of first?.leadingComments ?? []) {
      for (const match of comment.value.matchAll(/^\s*\*?\s*@jsxImportSource\s+(\S+)/gm))
        sources.add(match[1]);
    }
  }
  return [...sources];
}

/** File pragmas override project defaults. Never infer JSX semantics from the host alone. */
export function selectSourceAdapter(
  file: string,
  code: string,
  project: ProjectAdapters,
  explicit?: JsxFramework,
): AdapterSelection {
  const syntax = sourceSyntax(file);
  if (!syntax) return { adapter: null, reason: 'unknown-extension' };
  if (syntax === 'html' && isMountPage(code)) return { adapter: null, reason: 'mount-page' };
  if (syntax !== 'jsx') return { adapter: syntax, reason: 'extension' };

  let pragmas: string[];
  try {
    pragmas = jsxPragmas(code);
  } catch {
    return { adapter: null, reason: 'unsupported-jsx' };
  }
  if (pragmas.length > 1) return { adapter: null, reason: 'ambiguous-jsx' };
  if (!pragmas.length && explicit !== undefined) {
    return explicit === 'react' || explicit === 'solid'
      ? { adapter: explicit, reason: 'explicit' }
      : { adapter: null, reason: 'invalid-config' };
  }
  if (!pragmas.length && project.invalidConfig) return { adapter: null, reason: 'invalid-config' };
  const sources = pragmas.length ? pragmas : project.jsxImportSources;
  if (sources.length > 1) return { adapter: null, reason: 'ambiguous-jsx' };
  if (sources.length) {
    const adapter = sources[0] === 'solid-js' ? 'solid' : sources[0] === 'react' ? 'react' : null;
    return adapter
      ? { adapter, reason: pragmas.length ? 'pragma' : 'config' }
      : { adapter: null, reason: 'unsupported-jsx' };
  }
  const candidates = sourceAdapters.filter(
    (adapter) => adapter.syntax === 'jsx' && project.frameworks.includes(adapter.id),
  );
  if (candidates.length > 1) return { adapter: null, reason: 'ambiguous-jsx' };
  if (candidates.length) return { adapter: candidates[0].id, reason: 'dependency' };
  // Keep standalone JSX and custom factories working without claiming React.
  return { adapter: 'jsx', reason: 'syntax-only' };
}

// A file directive can disambiguate a mixed project, but cannot install a runtime.
export function adapterWriteRefusal(
  selection: AdapterSelection,
  project: ProjectAdapters,
): string | undefined {
  // A root tsconfig may describe just one workspace in a mixed app.
  if (
    selection.adapter === 'solid' &&
    selection.reason === 'config' &&
    project.frameworks.includes('react')
  )
    return 'Ambiguous JSX runtime. Set @jsxImportSource in this file.';
  if (selection.adapter === 'solid' && !project.frameworks.includes('solid')) {
    return 'Solid JSX editing requires an unambiguous Solid project.';
  }
  if (selection.adapter !== null) return;
  switch (selection.reason) {
    case 'ambiguous-jsx':
      return 'Ambiguous JSX runtime. Set @jsxImportSource in this file.';
    case 'invalid-config':
      return 'Cannot determine the JSX runtime. Check the project configuration.';
    case 'unsupported-jsx':
      return 'Unsupported JSX runtime or directive.';
    case 'mount-page':
      return 'This HTML page mounts an application. Edit its component instead.';
    case 'unknown-extension':
      return 'Unsupported source file type.';
  }
}
