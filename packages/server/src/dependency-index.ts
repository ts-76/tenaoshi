import * as fs from 'node:fs';
import * as path from 'node:path';
import { maxDependencyPath } from '@tenaoshi/core';
import type {
  DependencyBranch,
  DependencyDirection,
  DependencyEdge,
  DependencyKind,
  DependencyLocation,
  DependencyNode,
  DependencyQuery,
} from '@tenaoshi/core';
import {
  graphFile,
  graphModule,
  graphStyle,
  parseDependencySource,
  type Reference,
} from './dependency-source.js';
import { contentDigest } from './mutation-service.js';
import type { ProjectPaths } from './project-paths.js';

type Parsed = ReturnType<typeof parseDependencySource>;
type Entry = { signature: string; digest?: string; parsed?: Parsed };
type Target = { node: string } | { key: string } | { unknown: string };
type Link = { reference: Reference; target: Target; index: number };
type Alias = { pattern: string; paths: string[] };
const ignored = /^(?:\.|node_modules$|dist$|out$|build$|coverage$|vendor$|tests?$|__tests__$)/i;
const pageSize = 32;
const maxFileBytes = 256 * 1024;
const kinds: ReadonlySet<DependencyKind> = new Set([
  'import',
  're-export',
  'jsx',
  'stylesheet',
  'declaration',
  'override',
  'token',
  'route',
  'dynamic',
]);

function add<T>(map: Map<string, Set<T>>, key: string, value: T) {
  let set = map.get(key);
  if (!set) map.set(key, (set = new Set()));
  set.add(value);
}

function remove<T>(map: Map<string, Set<T>>, key: string, value: T) {
  const set = map.get(key);
  set?.delete(value);
  if (!set?.size) map.delete(key);
}

function statKey(stat: fs.Stats) {
  return [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
}

function readAliases(paths: ProjectPaths) {
  for (const name of ['tsconfig.json', 'jsconfig.json']) {
    try {
      const file = paths.resolve(name);
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.nlink > 1 || stat.size > maxFileBytes) continue;
      const raw = fs.readFileSync(file, 'utf8');
      // Preserve quoted strings when stripping JSONC comments and trailing commas.
      const jsonc = raw.replace(
        /("(?:\\.|[^"\\])*")|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
        (_match, quoted: string | undefined) => quoted ?? ' ',
      );
      const config = JSON.parse(
        jsonc.replace(
          /("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g,
          (_match, quoted: string | undefined) => quoted ?? '',
        ),
      );
      const options = config?.compilerOptions;
      const base = typeof options?.baseUrl === 'string' ? options.baseUrl : '.';
      const aliases = Object.entries(options?.paths ?? {}).flatMap(([pattern, values]) =>
        Array.isArray(values) && pattern.split('*').length <= 2
          ? [
              {
                pattern,
                paths: values
                  .filter(
                    (value): value is string =>
                      typeof value === 'string' && value.split('*').length <= 2,
                  )
                  .map((value) => path.posix.join(base, value)),
              },
            ]
          : [],
      );
      aliases.sort(
        (a, b) =>
          Number(a.pattern.includes('*')) - Number(b.pattern.includes('*')) ||
          b.pattern.split('*')[0].length - a.pattern.split('*')[0].length,
      );
      return { aliases, base: typeof options?.baseUrl === 'string' ? base : undefined };
    } catch {
      // Bundler and inherited aliases require runtime or additional project configuration.
    }
  }
  return { aliases: [] as Alias[] };
}

function bases(file: string, specifier: string, aliases: Alias[], base?: string) {
  if (/^(?:\.\.?\/)/.test(specifier)) return [path.posix.join(path.posix.dirname(file), specifier)];
  if (specifier.startsWith('/') && !specifier.startsWith('//')) return [specifier.slice(1)];
  for (const alias of aliases) {
    const [prefix, suffix] = alias.pattern.split('*');
    if (suffix === undefined && specifier === prefix) return alias.paths;
    if (
      suffix !== undefined &&
      specifier.startsWith(prefix) &&
      specifier.endsWith(suffix) &&
      specifier.length >= prefix.length + suffix.length
    ) {
      const capture = specifier.slice(prefix.length, specifier.length - suffix.length);
      return alias.paths.map((value) => value.replace('*', () => capture));
    }
  }
  return base ? [path.posix.join(base, specifier)] : [];
}

export class DependencyIndex {
  private entries = new Map<string, Entry>();
  private nodes = new Map<string, DependencyNode>();
  private members = new Map<string, Set<string>>();
  private keys = new Map<string, Set<string>>();
  private outgoing = new Map<string, Set<Link>>();
  private incoming = new Map<string, Set<Link>>();
  private links = new Map<string, Link[]>();
  private config: ReturnType<typeof readAliases> = { aliases: [] };
  private limited = false;
  private revision = 0;

  constructor(private paths: ProjectPaths) {}

  read(input: unknown) {
    const query = input as DependencyQuery | undefined;
    if (
      !query ||
      (query.direction !== 'dependencies' && query.direction !== 'dependents') ||
      (query.kind !== undefined && !kinds.has(query.kind)) ||
      (query.offset !== undefined &&
        (!Number.isSafeInteger(query.offset) || query.offset < 0 || query.offset > 100000))
    )
      throw Error('Invalid dependency query.');
    const { direction, kind, offset } = query;
    if ('location' in query) {
      const { location, digest } = query;
      if (
        !location ||
        typeof location.file !== 'string' ||
        location.file.length > 4096 ||
        !Number.isSafeInteger(location.line) ||
        location.line < 1 ||
        !Number.isSafeInteger(location.column) ||
        location.column < 1 ||
        typeof digest !== 'string' ||
        !/^[0-9a-f]{64}$/.test(digest)
      )
        throw Error('Invalid dependency root.');
      return this.start(location, digest, direction, kind, offset);
    }
    if (
      typeof query.id !== 'string' ||
      query.id.length > 8192 ||
      !Number.isSafeInteger(query.revision)
    )
      throw Error('Invalid dependency branch.');
    const { id, revision, trail } = query;
    if (trail === undefined) return this.branch(id, revision, direction, kind, offset);
    if (
      !Array.isArray(trail) ||
      trail.length > maxDependencyPath ||
      trail.some(
        (step) =>
          !step ||
          typeof step.id !== 'string' ||
          step.id.length > 8192 ||
          !kinds.has(step.kind) ||
          (step.direction !== 'dependencies' && step.direction !== 'dependents'),
      )
    )
      throw Error('Invalid dependency path.');
    if (revision !== this.revision) throw Error('Dependencies changed. Refresh Watch AST.');
    let focus = id;
    let pathLength = 0;
    for (const step of trail) {
      const [from, to] = step.direction === 'dependencies' ? [focus, step.id] : [step.id, focus];
      const connected =
        this.nodes.has(step.id) &&
        [...(this.outgoing.get(from) ?? [])].some(
          ({ reference, target }) =>
            reference.kind === step.kind &&
            ('node' in target
              ? target.node === to
              : 'key' in target && this.members.get(target.key)?.has(to)),
        );
      if (!connected) break;
      focus = step.id;
      pathLength++;
    }
    return {
      ...this.branch(focus, revision, direction, kind, pathLength === trail.length ? offset : 0),
      pathLength,
    };
  }

  private list(rootFile: string) {
    const files = new Map<string, { absolute: string; stat: fs.Stats }>();
    const pending = [''];
    let entries = 0;
    let bytes = 0;
    let limited = false;
    const include = (file: string) => {
      try {
        const absolute = this.paths.resolve(file);
        const stat = fs.statSync(absolute);
        if (
          path.relative(this.paths.root, absolute).split(path.sep).join('/') !== file ||
          !stat.isFile() ||
          stat.nlink > 1 ||
          stat.size > maxFileBytes ||
          files.size === 2500 ||
          bytes + stat.size > 16 * 1024 * 1024
        ) {
          limited = true;
          return;
        }
        files.set(file, { absolute, stat });
        bytes += stat.size;
      } catch {
        limited = true;
      }
    };
    include(rootFile);
    scan: while (pending.length) {
      let directory: fs.Dir | undefined;
      try {
        const folder = pending.pop()!;
        directory = fs.opendirSync(this.paths.resolve(folder || '.'));
        for (let entry = directory.readSync(); entry; entry = directory.readSync()) {
          if (++entries > 15000 || files.size === 2500) {
            limited = true;
            break scan;
          }
          if (ignored.test(entry.name)) continue;
          const file = path.posix.join(folder, entry.name);
          if (entry.isDirectory()) pending.push(file);
          else if (entry.isFile() && file !== rootFile && graphFile.test(file)) include(file);
        }
      } catch {
        limited = true;
      } finally {
        directory?.closeSync();
      }
    }
    this.limited = limited;
    return files;
  }

  private resolved(file: string, specifier: string, stylesheet: boolean) {
    if (/[:?#\\]/.test(specifier)) return;
    const scripts = ['.tsx', '.jsx', '.ts', '.js'];
    for (const base of bases(file, specifier, this.config.aliases, this.config.base)) {
      const exact = path.posix.normalize(base);
      const ext = path.posix.extname(exact);
      const candidates = this.entries.has(exact)
        ? [exact]
        : [
            ...(stylesheet ? ['.css', '.scss'] : [...scripts, '.astro']).map(
              (suffix) => exact + suffix,
            ),
            ...(stylesheet ? [] : scripts.map((suffix) => exact + '/index' + suffix)),
            ...(!stylesheet && /\.[cm]?js$/.test(ext)
              ? [exact.slice(0, -ext.length) + '.ts', exact.slice(0, -ext.length) + '.tsx']
              : []),
          ].filter((candidate) => this.entries.has(candidate));
      if (candidates.length) return candidates.length === 1 ? candidates[0] : undefined;
    }
  }

  private connect(file: string, parsed: Parsed) {
    const links = parsed.references.map((reference, index): Link => {
      const to = reference.to;
      if (!('specifier' in to)) return { reference, target: to, index };
      const resolved = this.resolved(
        file,
        to.specifier,
        reference.kind === 'stylesheet' || to.className !== undefined,
      );
      const root = resolved && this.entries.get(resolved)?.parsed?.root;
      const target =
        root && resolved
          ? to.className
            ? { key: 'class:' + resolved + ':' + to.className }
            : { node: root }
          : { unknown: to.specifier };
      return { reference, target, index };
    });
    const before = this.links.get(file);
    if (
      before?.length === links.length &&
      before.every(
        (link, index) => JSON.stringify(link.target) === JSON.stringify(links[index].target),
      )
    )
      return;
    this.disconnect(file);
    this.links.set(file, links);
    for (const link of links) {
      add(this.outgoing, link.reference.from, link);
      if ('node' in link.target) add(this.incoming, 'node:' + link.target.node, link);
      if ('key' in link.target) add(this.incoming, link.target.key, link);
    }
  }

  private disconnect(file: string) {
    for (const link of this.links.get(file) ?? []) {
      remove(this.outgoing, link.reference.from, link);
      if ('node' in link.target) remove(this.incoming, 'node:' + link.target.node, link);
      if ('key' in link.target) remove(this.incoming, link.target.key, link);
    }
    this.links.delete(file);
  }

  private refresh(rootFile: string) {
    const wasLimited = this.limited;
    const files = this.list(rootFile);
    const config = readAliases(this.paths);
    let resolveAgain = JSON.stringify(config) !== JSON.stringify(this.config);
    this.config = config;
    const dirty = new Set<string>();

    for (const file of this.entries.keys()) {
      if (!files.has(file)) {
        this.replace(file);
        resolveAgain = true;
      }
    }
    for (const [file, { absolute, stat }] of files) {
      const signature = statKey(stat);
      const previous = this.entries.get(file);
      if (previous?.signature === signature) continue;
      let next: Entry = { signature };
      try {
        const source = fs.readFileSync(absolute, 'utf8');
        const digest = contentDigest(source);
        if (previous?.digest === digest) {
          previous.signature = signature;
          continue;
        }
        next = { signature, digest, parsed: parseDependencySource(file, absolute, source) };
      } catch {
        // A temporarily broken file must never retain its previous source links.
      }
      if (!previous || !!previous.parsed !== !!next.parsed) resolveAgain = true;
      this.replace(file, next);
      dirty.add(file);
    }
    const rewired = resolveAgain ? this.entries.keys() : dirty;
    for (const file of rewired) {
      const parsed = this.entries.get(file)?.parsed;
      if (parsed) this.connect(file, parsed);
    }
    if (dirty.size || resolveAgain || wasLimited !== this.limited) this.revision++;
  }

  private replace(file: string, next?: Entry) {
    const previous = this.entries.get(file)?.parsed;
    this.disconnect(file);
    for (const node of previous?.nodes ?? []) this.nodes.delete(node.id);
    for (const [key, id] of previous?.keys ?? []) {
      remove(this.members, key, id);
      remove(this.keys, id, key);
    }
    if (!next) {
      this.entries.delete(file);
      return;
    }
    this.entries.set(file, next);
    for (const node of next.parsed?.nodes ?? []) this.nodes.set(node.id, node);
    for (const [key, id] of next.parsed?.keys ?? []) {
      add(this.members, key, id);
      add(this.keys, id, key);
    }
  }

  start(
    location: DependencyLocation,
    digest: string,
    direction: DependencyDirection,
    kind?: DependencyKind,
    offset = 0,
  ) {
    const absolute = this.paths.sourceFile(location.file);
    const file = path.relative(this.paths.root, absolute).split(path.sep).join('/');
    if (!graphModule.test(file) && !graphStyle.test(file))
      throw Error('Unsupported dependency root.');
    this.refresh(file);
    const entry = this.entries.get(file);
    if (!entry?.parsed || entry.digest !== digest)
      throw Error('The watched source changed. Refresh Watch AST.');
    const id = graphStyle.test(file)
      ? entry.parsed.nodes.find(
          ({ location: site }) => site.line === location.line && site.column === location.column,
        )?.id
      : entry.parsed.root;
    return this.branch(id ?? entry.parsed.root, this.revision, direction, kind, offset);
  }

  branch(
    id: string,
    revision: number,
    direction: DependencyDirection,
    kind?: DependencyKind,
    offset = 0,
  ): DependencyBranch {
    if (revision !== this.revision) throw Error('Dependencies changed. Refresh Watch AST.');
    const node = this.nodes.get(id);
    if (!node) throw Error('This dependency is unavailable.');
    const neighbors: DependencyBranch['neighbors'] = [];
    let total = 0;
    let jsxReferences = 0;
    const record = (link: Link, other: DependencyNode) => {
      const {
        reference: { kind: edgeKind, site, label },
      } = link;
      if (
        edgeKind === 'jsx' ||
        (direction === 'dependents' && edgeKind === 'declaration' && other.kind === 'module')
      )
        jsxReferences++;
      if (kind && edgeKind !== kind) return;
      if (total++ < offset || neighbors.length >= pageSize) return;
      const status =
        other.kind === 'unresolved' || /[[\]:*]/.test(other.route ?? '')
          ? 'unverified'
          : 'candidate';
      const edge: DependencyEdge = { kind: edgeKind, site, label, status };
      neighbors.push({ node: other, edge });
    };
    function keyLabel(key: string) {
      return key.slice(key.lastIndexOf(':') + 1);
    }
    if (direction === 'dependencies') {
      for (const link of this.outgoing.get(id) ?? []) {
        const target = link.target;
        const ids =
          'node' in target
            ? [target.node]
            : 'key' in target
              ? this.members.get(target.key)
              : undefined;
        if (Array.isArray(ids) || ids?.size) {
          for (const neighbor of ids) {
            const other = this.nodes.get(neighbor);
            if (other && (neighbor !== id || link.reference.kind !== 'override'))
              record(link, other);
          }
        } else if (
          link.reference.kind !== 'override' &&
          !('key' in target && target.key.startsWith('class:') && !target.key.includes('.module.'))
        ) {
          const label =
            'unknown' in target
              ? target.unknown
              : 'key' in target
                ? keyLabel(target.key)
                : 'Unavailable';
          record(link, {
            id: id + ':unresolved:' + link.index,
            kind: 'unresolved',
            label: label.slice(0, 180),
            location: link.reference.site,
            absolute: node.absolute,
          });
        }
      }
    } else {
      for (const key of ['node:' + id, ...(this.keys.get(id) ?? [])]) {
        for (const link of this.incoming.get(key) ?? []) {
          const other = this.nodes.get(link.reference.from);
          if (other && (other.id !== id || link.reference.kind !== 'override')) record(link, other);
        }
      }
    }
    return {
      revision: this.revision,
      node,
      neighbors,
      total,
      jsxReferences,
      limited: this.limited || [...this.entries.values()].some((entry) => !entry.parsed),
    };
  }
}
