import type { EditorConfig } from '../editor-html.js';
import {
  categoryAliases,
  commandAliases,
  homePageAliases,
  paletteText,
} from './command-palette-language.js';
import {
  historyCommandBlock,
  insertCommandBlock,
  sourceCommandBlock,
  stagedReviewBlock,
} from './editor-command-availability.js';
import { layerDisplayName, type EditorSnapshot, type Layer } from './editor-model.js';
import type { Language } from './language.js';
import { normalizePagePath } from './responsive-boards.js';
import { createSourceMapping } from '../source-mapping.js';

const commands = [
  ['review', 'Command', 'Review staged changes'],
  ['ai', 'Command', 'Work with AI'],
  ['undo', 'Command', 'Undo'],
  ['redo', 'Command', 'Redo'],
  ['frame', 'Command', 'Insert frame'],
  ['rectangle', 'Command', 'Insert rectangle'],
  ['text', 'Command', 'Insert text'],
  ['layers', 'Setting', 'Toggle layers panel'],
  ['properties', 'Setting', 'Toggle properties panel'],
  ['light', 'Setting', 'Use light appearance'],
  ['dark', 'Setting', 'Use dark appearance'],
  ['system', 'Setting', 'Use system appearance'],
  ['en', 'Setting', 'Switch editor to English'],
  ['ja', 'Setting', 'Switch editor to Japanese'],
] as const;

export type Command = (typeof commands)[number][0];
type Category = keyof typeof categoryAliases;
type SourceTarget = { file: string; line: number };
type Target =
  | { kind: 'command'; command: Command }
  | { kind: 'layer'; layer: Layer }
  | { kind: 'page'; path: string }
  | ({ kind: 'source' } & SourceTarget);

export interface PaletteEntry {
  id: string;
  category: Category;
  title: string;
  translateTitle?: boolean;
  detail?: string;
  aliases?: readonly string[];
  target: Target;
}

export interface ProjectCatalog {
  files: string[];
  components: (SourceTarget & { name: string; column: number; exportName?: string | null })[];
  tokens: (SourceTarget & { name: string; value: string; scope: string })[];
  partial: boolean;
}

export async function loadProjectCatalog(config: EditorConfig, signal: AbortSignal) {
  const response = await fetch(config.annotationsUrl!, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + config.token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ action: 'command-palette-catalog' }),
    signal,
  });
  if (!response.ok) throw new Error('Project search is unavailable.');
  return (await response.json()) as ProjectCatalog;
}

const sourceMapping = createSourceMapping();
const fileName = (file: string) => file.split(/[\\/]/).at(-1) ?? file;

export function isCatalogEntryId(id: string | undefined) {
  return id !== undefined && /^(?:file:|\["(?:component|token)",)/.test(id);
}

function layerEntries(layers: Layer[], path: string, files: ReadonlySet<string>): PaletteEntry[] {
  const entries: PaletteEntry[] = [];
  const projectFiles = new Map<string, string>();
  function projectFile(file: string) {
    if (!files.size) return file;
    const cached = projectFiles.get(file);
    if (cached !== undefined) return cached;
    const parts = file.split('/');
    while (parts.length) {
      const candidate = parts.join('/');
      if (files.has(candidate)) {
        projectFiles.set(file, candidate);
        return candidate;
      }
      parts.shift();
    }
    projectFiles.set(file, file);
    return file;
  }
  function visit(nodes: Layer[], parents: string[], ancestry: string[]) {
    const counts = new Map<string, number>();
    const seen = new Map<string, number>();
    for (const node of nodes) counts.set(node.id, (counts.get(node.id) ?? 0) + 1);
    for (const layer of nodes) {
      const ordinal = (seen.get(layer.id) ?? 0) + 1;
      seen.set(layer.id, ordinal);
      const source = sourceMapping.parse(layer.id);
      const name = layerDisplayName(layer);
      const title = (counts.get(layer.id) ?? 0) > 1 ? name + ' (' + ordinal + ')' : name;
      const location = source && `${projectFile(source.file)}:${source.line}:${source.column}`;
      const branch = [...ancestry, layer.id + '#' + ordinal];
      entries.push({
        id: JSON.stringify(['layer', path, ...branch]),
        category: 'Layer',
        title,
        detail: [parents.join(' › '), location].filter(Boolean).join(' · '),
        aliases: [
          layer.name,
          layer.className ?? '',
          source?.file ?? '',
          ...(layer.autoLayout ? [paletteText('ja', name)] : []),
        ],
        target: { kind: 'layer', layer },
      });
      if (layer.children.length) visit(layer.children, [...parents, title], branch);
    }
  }
  visit(layers, [], []);
  return entries;
}

export function paletteEntries(
  layers: Layer[],
  path: string,
  pages: ReadonlyMap<string, string>,
  catalog: ProjectCatalog | undefined,
  recent: string[],
) {
  const entries: PaletteEntry[] = commands.map(([command, category, title]) => ({
    id: command,
    category,
    title,
    translateTitle: true,
    aliases: commandAliases[command],
    target: { kind: 'command', command },
  }));
  entries.push(...layerEntries(layers, path, new Set(catalog?.files)));
  const knownPages = new Map<string, string>();
  for (const [path, title] of pages) {
    const page = normalizePagePath(path);
    if (page && (title || !knownPages.has(page))) knownPages.set(page, title);
  }
  if (!knownPages.has('/')) knownPages.set('/', '');
  for (const id of recent) {
    const page = id.startsWith('page:') && normalizePagePath(id.slice(5));
    if (page && !knownPages.has(page)) knownPages.set(page, '');
  }
  for (const [page, name] of knownPages) {
    const label = name || (page === '/' ? 'Home page' : '');
    entries.push({
      id: 'page:' + page,
      category: 'Page',
      title: label || decodeURIComponent(page),
      detail: label ? page : undefined,
      translateTitle: label === 'Home page',
      aliases: page === '/' ? homePageAliases : [decodeURIComponent(page)],
      target: { kind: 'page', path: page },
    });
  }
  for (const file of catalog?.files ?? []) {
    entries.push({
      id: 'file:' + file,
      category: 'File',
      title: fileName(file),
      detail: file,
      target: { kind: 'source', file, line: 1 },
    });
  }
  for (const { name, file, line, column, exportName } of catalog?.components ?? []) {
    entries.push({
      id: JSON.stringify(['component', file, line, column, name, exportName]),
      category: 'Component',
      title: name,
      detail:
        (exportName && exportName !== name && exportName !== 'default' ? exportName + ' · ' : '') +
        `${file}:${line}:${column}`,
      aliases: exportName ? [exportName] : [],
      target: { kind: 'source', file, line },
    });
  }
  const tokenOccurrences = new Map<string, number>();
  for (const { name, file, line, value, scope } of catalog?.tokens ?? []) {
    const declaration = ['token', file, line, name, scope];
    const group = JSON.stringify(declaration);
    const occurrence = (tokenOccurrences.get(group) ?? 0) + 1;
    tokenOccurrences.set(group, occurrence);
    entries.push({
      id: JSON.stringify([...declaration, occurrence]),
      category: 'Token',
      title: name,
      detail: `${value} · ${file}:${line} · ${scope}`,
      target: { kind: 'source', file, line },
    });
  }
  return [...new Map(entries.map((entry) => [entry.id, entry])).values()];
}

export function paletteTitle(entry: PaletteEntry, language: Language) {
  return entry.translateTitle ? paletteText(language, entry.title) : entry.title;
}

function normalize(text: string) {
  return text.normalize('NFKC').toLowerCase();
}

const searchableCategories = new Map(
  Object.entries(categoryAliases).map(([category, aliases]) => [
    category,
    normalize([category, paletteText('ja', category), ...aliases].join(' ')),
  ]),
);

// Reuse normalized text across keystrokes without retaining closed palettes.
const searchableEntries = new WeakMap<
  PaletteEntry,
  { title: string; japanese: string; aliases: string; category: string }
>();

function searchableEntry(entry: PaletteEntry) {
  let fields = searchableEntries.get(entry);
  if (!fields) {
    const title = normalize(paletteTitle(entry, 'en'));
    const japanese = entry.translateTitle ? normalize(paletteTitle(entry, 'ja')) : title;
    fields = {
      title,
      japanese,
      aliases: normalize([entry.detail, ...(entry.aliases ?? [])].join(' ')),
      category: searchableCategories.get(entry.category)!,
    };
    searchableEntries.set(entry, fields);
  }
  return fields;
}

function recentEntryId(id: string, entries: PaletteEntry[]) {
  if (id.startsWith('page:')) return 'page:' + (normalizePagePath(id.slice(5)) ?? '');
  if (id.startsWith('["token",')) {
    try {
      const parts: unknown = JSON.parse(id);
      if (Array.isArray(parts) && parts.length === 6 && typeof parts[5] === 'string') {
        // Older history stored the value. Only migrate when the location identifies one declaration.
        const prefix = JSON.stringify(parts.slice(0, 5)).slice(0, -1) + ',';
        const matches = entries.filter((entry) => entry.id.startsWith(prefix));
        if (matches.length === 1) return matches[0].id;
      }
    } catch {
      // Ignore invalid stored entries.
    }
  }
  return id;
}

function wordRank(
  { title, japanese, aliases, category }: ReturnType<typeof searchableEntry>,
  word: string,
) {
  if (word === title || word === japanese) return 0;
  const primary = title.indexOf(word);
  if (primary === 0) return 1;
  const translated = japanese === title ? primary : japanese.indexOf(word);
  if (translated === 0) return 1;
  if (primary > 0 || translated > 0) return 2;
  if (aliases.includes(word)) return 3;
  if (category.includes(word)) return 4;
  return -1;
}

export function searchPalette(entries: PaletteEntry[], query: string, recent: string[]) {
  const term = normalize(query.trim());
  if (!term) {
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const ids = new Set(recent.map((id) => recentEntryId(id, entries)));
    const used = [...ids].flatMap((id) => byId.get(id) ?? []);
    return used.length ? used : entries.filter(({ target }) => target.kind === 'command');
  }
  const words = term.split(/\s+/);
  const matches: { entry: PaletteEntry; rank: number }[] = [];
  for (const entry of entries) {
    const fields = searchableEntry(entry);
    if (term === fields.title || term === fields.japanese) {
      matches.push({ entry, rank: -1 });
      continue;
    }
    let rank = 0;
    for (const word of words) {
      const score = wordRank(fields, word);
      if (score < 0) {
        rank = -1;
        break;
      }
      rank += score;
    }
    if (rank >= 0) matches.push({ entry, rank });
  }
  return matches
    .sort((left, right) => left.rank - right.rank)
    .slice(0, 100)
    .map(({ entry }) => entry);
}

export function paletteBlock(entry: PaletteEntry, snapshot: EditorSnapshot) {
  const { target } = entry;
  if (target.kind === 'command') {
    if (target.command === 'review') return stagedReviewBlock(snapshot);
    if (target.command === 'undo' || target.command === 'redo')
      return historyCommandBlock(snapshot, target.command);
    if (target.command === 'frame' || target.command === 'rectangle' || target.command === 'text')
      return insertCommandBlock(snapshot);
    return;
  }
  if (target.kind === 'source') {
    if (snapshot.connection !== 'ready') return 'Connect to Tenaoshi first.';
    return;
  }
  if (!snapshot.previewReady) return 'Wait for the preview to load.';
  if (target.kind === 'layer') {
    if (snapshot.protection.invisible.has(target.layer.instanceId)) return 'This layer is hidden.';
    return;
  }
  const blocked = sourceCommandBlock(snapshot);
  if (blocked) return blocked;
  if (snapshot.hasDraft) return 'Apply or discard staged changes first.';
  if (snapshot.direct) return 'Revoke direct MCP access before changing pages.';
}
