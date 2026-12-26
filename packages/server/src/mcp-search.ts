import * as fs from 'node:fs';
import * as path from 'node:path';
import { scanSourceFile, scanJsxSource, type ComponentBucket } from '@tenaoshi/core';
import { contentDigest } from './mutation-service.js';
import { maxScanBytes } from './inline-style-scan.js';
import type { ProjectPaths } from './project-paths.js';
import { scanDesignTokens } from './design-tokens.js';

export function searchTokens(paths: ProjectPaths, query: string, limit: number) {
  const { definitions, limited, skipped } = scanDesignTokens(paths).result;
  const term = query.toLowerCase();
  const matches = definitions.filter(
    ({ name, value }) => name.toLowerCase().includes(term) || value.toLowerCase().includes(term),
  );
  return {
    items: matches.slice(0, limit).map(({ name, value, file, line, label, theme }) => ({
      name,
      value,
      file,
      line,
      scope: label,
      theme,
    })),
    truncated: limited || matches.length > limit,
    skipped,
  };
}

type ComponentHit = Pick<
  ComponentBucket,
  'name' | 'exportType' | 'exportName' | 'exportNames' | 'line' | 'column'
>;
type ComponentCache = Map<string, { digest: string; hits: ComponentHit[] }>;
const lastScan = new WeakMap<ProjectPaths, ComponentCache>();

export function searchComponents(paths: ProjectPaths, query: string, limit: number) {
  const term = query.toLowerCase();
  const items = [];
  let skipped = 0,
    remaining = maxScanBytes,
    entries = 0;
  // Re-read authorized files on every search, including equal-size external edits.
  // Only keep compact symbol data from the last scan, never source or JSX trees.
  const previous = lastScan.get(paths);
  const current: ComponentCache = new Map();
  function rememberScan(truncated: boolean) {
    // A short MCP query must not evict the rest of a warm palette catalog.
    // A complete scan always replaces it to drop deleted files.
    if (!truncated || !previous || current.size >= previous.size) {
      lastScan.set(paths, current);
      return;
    }
    // Refresh visited entries without growing the retained catalog across partial scans.
    for (const [file, entry] of current) {
      if (previous.has(file)) previous.set(file, entry);
    }
  }
  function components(absolute: string): ComponentHit[] {
    if (!/\.[jt]sx?$/i.test(absolute)) return scanSourceFile(absolute);
    const source = fs.readFileSync(absolute, 'utf8');
    const digest = contentDigest(source);
    const cached = previous?.get(absolute);
    const hits =
      cached?.digest === digest
        ? cached.hits
        : scanJsxSource(absolute, source).map(
            ({ name, exportType, exportName, exportNames, line, column }) => ({
              name,
              exportType,
              exportName,
              exportNames,
              line,
              column,
            }),
          );
    current.set(absolute, { digest, hits });
    return hits;
  }
  // Scan current files, not a potentially stale or user-edited registry JSON.
  const folders = [''];
  while (folders.length) {
    const folder = folders.pop()!;
    let dir: fs.Dir;
    try {
      dir = fs.opendirSync(paths.resolve(folder || '.'));
    } catch {
      skipped++;
      continue;
    }
    try {
      for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
        if (++entries > 20000) {
          rememberScan(true);
          return { items, truncated: true, skipped };
        }
        if (
          entry.name.startsWith('.') ||
          /^(node_modules|dist|out|build|coverage|vendor|tests?|__tests__)$/.test(entry.name)
        )
          continue;
        const file = path.posix.join(folder, entry.name);
        if (entry.isDirectory()) {
          folders.push(file);
          continue;
        }
        if (!entry.isFile() || !/\.(?:[jt]sx?|vue|svelte|astro|html)$/i.test(file)) continue;
        try {
          const absolute = paths.sourceFile(file);
          const size = fs.statSync(absolute).size;
          if (size > 512 * 1024 || size > remaining) {
            skipped++;
            continue;
          }
          remaining -= size;
          for (const {
            name,
            exportType,
            exportName: primary,
            exportNames,
            line,
            column,
          } of components(absolute)) {
            for (const exportName of exportNames?.length ? exportNames : [primary]) {
              if (!name.toLowerCase().includes(term) && !exportName?.toLowerCase().includes(term))
                continue;
              if (items.length === limit) {
                rememberScan(true);
                return { items, truncated: true, skipped };
              }
              items.push({
                name,
                file,
                line,
                column: column + 1,
                exportType:
                  exportName === undefined
                    ? exportType
                    : exportName === null
                      ? 'local'
                      : exportName === 'default'
                        ? 'default'
                        : 'named',
                exportName,
              });
            }
          }
        } catch {
          skipped++;
        }
      }
    } finally {
      dir.closeSync();
    }
  }
  rememberScan(false);
  return { items, truncated: false, skipped };
}
