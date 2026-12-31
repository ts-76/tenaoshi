import * as fs from 'fs';
import * as path from 'path';
import { parse, type ParseError } from 'jsonc-parser';
import { sourceAdapters, type SourceAdapterId } from './source-adapters.js';
import type { MetaFrameworkId, ProjectMeta } from './types.js';

const hosts = [
  ['next', 'next'],
  ['nuxt', 'nuxt'],
  ['astro', 'astro'],
  ['@sveltejs/kit', 'sveltekit'],
  ['@solidjs/start', 'solidstart'],
] as const;
const buildTools = ['vite', 'webpack', 'turbopack'] as const;

export interface ProjectAdapters {
  frameworks: SourceAdapterId[];
  metaFramework: MetaFrameworkId | 'sveltekit' | 'solidstart';
  buildTools: (typeof buildTools)[number][];
  jsxImportSources: string[];
  invalidConfig: boolean;
}

function detectDependencies(
  projectRoot: string,
  includePeers = true,
): Omit<ProjectAdapters, 'jsxImportSources'> & {
  installed: (name: string) => boolean;
} {
  let deps: Record<string, string> = {};
  let invalidConfig = false;
  const pkgPath = path.join(projectRoot, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
      deps = {
        ...pkg.dependencies,
        ...pkg.devDependencies,
        ...(includePeers && pkg.peerDependencies),
      };
    } catch {
      invalidConfig = true;
    }
  }
  const installed = (name: string) => !!deps[name];
  const frameworks = sourceAdapters
    .filter((adapter) => adapter.dependencies.some(installed))
    .map((adapter) => adapter.id);
  const metaFramework = hosts.find(([name]) => installed(name))?.[1] ?? 'none';
  return {
    frameworks,
    metaFramework,
    buildTools: buildTools.filter(installed),
    invalidConfig,
    installed,
  };
}

/** Project evidence, independent of file syntax. Never run a project's config code. */
export function detectProjectAdapters(projectRoot: string): ProjectAdapters {
  const { installed, ...project } = detectDependencies(projectRoot);
  const sources = new Set<string>();
  for (const name of ['tsconfig.json', 'tsconfig.app.json', 'jsconfig.json']) {
    const file = path.join(projectRoot, name);
    if (!fs.existsSync(file)) continue;
    try {
      const errors: ParseError[] = [];
      const config = parse(fs.readFileSync(file, 'utf8'), errors, { allowTrailingComma: true });
      const source = config?.compilerOptions?.jsxImportSource;
      if (errors.length || (source !== undefined && typeof source !== 'string'))
        project.invalidConfig = true;
      else if (source !== undefined) sources.add(source);
    } catch {
      project.invalidConfig = true;
    }
  }
  // A known alternative runtime must not silently fall through to the JSX writer.
  if (!sources.size && installed('preact')) sources.add('preact');
  return { ...project, jsxImportSources: [...sources] };
}

/** Preserve the published unions and legacy summary. Use detectProjectAdapters for selection. */
export function detectProjectMeta(projectRoot: string): ProjectMeta {
  const { frameworks, installed } = detectDependencies(projectRoot, false);
  const framework = frameworks.find((id) => id !== 'solid') ?? 'unknown';
  const metaFramework =
    framework === 'react' && installed('next')
      ? 'next'
      : framework === 'vue' && installed('nuxt')
        ? 'nuxt'
        : framework === 'astro'
          ? 'astro'
          : 'none';
  const src = path.join(projectRoot, 'src');
  return { framework, metaFramework, srcDir: fs.existsSync(src) ? src : projectRoot };
}
