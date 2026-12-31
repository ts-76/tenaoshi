import * as fs from 'node:fs';
import * as path from 'node:path';
import { parse } from '@babel/parser';
import { traverseFast, type Node } from '@babel/types';
import { isGeneratedStylesheet } from '@tenaoshi/core';
import { parseStylesheet } from './css-rule-mutations.js';
import { contentDigest } from './mutation-service.js';
import type { ProjectPaths } from './project-paths.js';

type Kind = 'color' | 'length';
type Location = { file: string; line: number; label: string; id: string | null };
type Definition = Location & {
  name: string;
  value: string;
  kind?: Kind;
  theme: boolean;
};
type Target = {
  file: string;
  expectedDigest: string;
  start: number;
  end: number;
  kind: Kind;
  prefix: string;
};
const color = /^#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})$/i;
const length = /^(?:0|(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|%|vh|vw))$/;
const kindOf = (value: string): Kind | undefined =>
  color.test(value) ? 'color' : length.test(value) ? 'length' : undefined;

// A different stylesheet may never load on the page using this literal.
function literalKey(file: string, value: string) {
  return JSON.stringify([file, normalizeLiteral(value)]);
}

function normalizeLiteral(value: string) {
  if (!color.test(value)) return value;
  const hex = value.slice(1).toLowerCase();
  return '#' + (hex.length <= 4 ? hex.replace(/./g, '$&$&') : hex);
}

function cssIdentifier(name: string) {
  return name.replace(
    /\\(?:([a-f\d]{1,6})(?:\r\n|[ \t\r\n\f])?|([^\r\n\f]))/gi,
    (_, hex: string | undefined, char: string) => {
      if (!hex) return char;
      const n = Number.parseInt(hex, 16);
      return n === 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)
        ? '\uFFFD'
        : String.fromCodePoint(n);
    },
  );
}

// Only exact source spans from a fresh scan can be replaced. Never evaluate a config.
export function scanDesignTokens(paths: ProjectPaths, className?: string) {
  const definitions: Definition[] = [];
  const references = new Map<string, Location[]>();
  const literals: (Location & { value: string })[] = [];
  const unavailable = new Set<string>();
  const targets = new Map<string, Target>();
  let remaining = 8 * 1024 * 1024,
    entries = 0,
    skipped = 0,
    findings = 0;
  let limited = false;
  const pending = [''];
  const candidates: [string, string][] = [];
  function scan(file: string, code: string, names?: ReadonlySet<string>) {
    const digest = contentDigest(code);
    function location(
      line: number,
      label: string,
      start: number,
      raw: string,
      kind?: Kind,
      prefix = '',
    ): Location {
      let id = null;
      if (kind && start >= 0 && code.slice(start, start + raw.length) === raw) {
        id = contentDigest(JSON.stringify([file, digest, start, raw, kind, prefix]));
        targets.set(id, {
          file,
          expectedDigest: digest,
          start,
          end: start + raw.length,
          kind,
          prefix,
        });
      }
      return { file, line, label, id };
    }
    function use(name: string, loc: Location) {
      const list = references.get(name) ?? [];
      list.push(loc);
      references.set(name, list);
    }
    if (className) {
      const tree = parse(code, { sourceType: 'unambiguous', plugins: ['jsx', 'typescript'] });
      traverseFast(tree, (node) => {
        if (
          node.type !== 'JSXAttribute' ||
          (node.name.name !== 'className' && node.name.name !== 'class')
        )
          return;
        const value =
          node.value?.type === 'JSXExpressionContainer' ? node.value.expression : node.value;
        if (value?.type !== 'StringLiteral' || !value.value.split(/\s+/).includes(className))
          return;
        if (findings >= 2000) {
          limited = true;
          return;
        }
        use(className, { file, line: node.loc?.start.line ?? 1, label: className, id: null });
        findings++;
      });
      return;
    }
    if (file.endsWith('.css')) {
      const sheet = parseStylesheet(code, file);
      if (!names)
        sheet.walkAtRules((rule) => {
          // PostCSS may split an escaped at-keyword between name and params.
          const start = rule.source?.start?.offset;
          if (start == null) return;
          const header = code.slice(
            start + (code.startsWith('\uFEFF') ? 1 : 0),
            (rule.source?.end?.offset ?? code.length) + 2,
          );
          const match =
            /^@((?:[\w-]|\\(?:[a-f\d]{1,6}(?:\r\n|[ \t\r\n\f])?|[^\r\n\f]))+)(?:\s|\/\*[\s\S]*?\*\/)+((?:[^\s{;/\\]|\\(?:[a-f\d]{1,6}(?:\r\n|[ \t\r\n\f])?|[^\r\n\f]))+)/i.exec(
              header,
            );
          if (match && cssIdentifier(match[1]).toLowerCase() === 'property')
            unavailable.add(cssIdentifier(match[2]));
        });
      sheet.walkDecls((decl) => {
        if (findings >= 2000) {
          limited = true;
          return false;
        }
        const parent = decl.parent;
        const pos = decl.source?.start;
        if (!pos || !parent) return;
        // Escaped spellings may shadow a plain token, but are never write targets.
        if (!names && decl.prop.includes('\\')) unavailable.add(cssIdentifier(decl.prop));
        const line = pos.line;
        const start = pos.offset + decl.prop.length + (decl.raws.between ?? ':').length;
        const raw = decl.value;
        const theme = parent.type === 'atrule' && parent.name === 'theme';
        const selector =
          parent.type === 'rule' ? parent.selector.slice(0, 100) : theme ? '@theme' : 'CSS';
        if (!names && /^--[\w-]+$/.test(decl.prop)) {
          // PostCSS includes trailing whitespace in unterminated custom properties.
          // Keep it outside the editable value span.
          const value = raw.replace(/[ \t\r\n\f]+$/, '');
          const kind = kindOf(value);
          const global =
            parent.parent?.type === 'root' &&
            (theme || (parent.type === 'rule' && parent.selector === ':root'));
          const valid =
            !theme ||
            (kind === 'color'
              ? decl.prop.startsWith('--color-')
              : /^--spacing(?:-|$)/.test(decl.prop));
          definitions.push({
            ...location(line, selector, start, value, global && valid ? kind : undefined),
            name: decl.prop,
            value: value.slice(0, 120),
            kind,
            theme,
          });
          findings++;
          return;
        }
        if (
          names &&
          parent.type === 'rule' &&
          parent.parent?.type === 'root' &&
          literals.length < 2000
        ) {
          const kind = kindOf(raw);
          const matches =
            kind === 'color'
              ? /^(?:color|background-color|border(?:-(?:top|bottom|left|right))?-color|outline-color|fill|stroke)$/
              : /^(?:(?:padding|margin)(?:-(?:top|bottom|left|right|inline|block)(?:-start|-end)?)?|(?:row-|column-)?gap)$/;
          if (kind && matches.test(decl.prop) && names.has('literal:' + literalKey(file, raw))) {
            const site = location(line, selector + ' · ' + decl.prop, start, raw, kind);
            if (site.id) literals.push({ ...site, value: raw });
          }
        }
        const ref = /^var\(\s*(--[\w-]+)\s*\)$/.exec(raw);
        if (!ref || !names?.has(ref[1])) return;
        const kind =
          /^(?:color|background-color|(?:border(?:-(?:top|bottom|left|right))?|outline|fill|stroke)-color|fill|stroke)$/.test(
            decl.prop,
          )
            ? 'color'
            : /^(?:padding|margin|gap|row-gap|column-gap|width|height|font-size|border-radius)(?:-(?:top|bottom|left|right))?$/.test(
                  decl.prop,
                )
              ? 'length'
              : undefined;
        use(ref[1], location(line, selector + ' · ' + decl.prop, start, raw, kind));
        findings++;
      });
      return;
    }
    const ast = parse(code, { sourceType: 'unambiguous', plugins: ['jsx', 'typescript'] });
    if (/^tailwind\.config\.(js|ts)$/.test(file)) {
      function visit(node: Node, keys: string[]) {
        if (keys.length > 10 || findings >= 2000) {
          limited = true;
          return;
        }
        if (node.type === 'TSSatisfiesExpression' || node.type === 'TSAsExpression') {
          visit(node.expression, keys);
          return;
        }
        if (node.type === 'ObjectExpression') {
          for (const item of node.properties) {
            if (item.type !== 'ObjectProperty' || item.computed) continue;
            const key =
              item.key.type === 'Identifier'
                ? item.key.name
                : item.key.type === 'StringLiteral'
                  ? item.key.value
                  : item.key.type === 'NumericLiteral'
                    ? String(item.key.value)
                    : '';
            if (key && /^[\w.-]+$/.test(key)) visit(item.value, [...keys, key]);
          }
          return;
        }
        if (keys[0] !== 'theme') return;
        const [group, ...parts] = keys.slice(keys[1] === 'extend' ? 2 : 1);
        if (!parts.length || !['colors', 'spacing'].includes(group)) return;
        const name =
          '--' +
          (group === 'colors' ? 'color' : 'spacing') +
          '-' +
          parts.filter((key) => key !== 'DEFAULT').join('-');
        const value = node.type === 'StringLiteral' ? node.value : 'Dynamic';
        const kind = kindOf(value);
        const editable = kind === (group === 'colors' ? 'color' : 'length');
        definitions.push({
          ...location(
            node.loc?.start.line ?? 1,
            keys.join('.'),
            (node.start ?? -2) + 1,
            value,
            editable ? kind : undefined,
          ),
          name,
          value: value.slice(0, 120),
          kind,
          theme: true,
        });
        findings++;
      }
      for (const stmt of ast.program.body) {
        if (stmt.type === 'ExportDefaultDeclaration') visit(stmt.declaration, []);
        if (
          stmt.type === 'ExpressionStatement' &&
          stmt.expression.type === 'AssignmentExpression' &&
          stmt.expression.operator === '=' &&
          code.slice(stmt.expression.left.start!, stmt.expression.left.end!) === 'module.exports'
        )
          visit(stmt.expression.right, []);
      }
      return;
    }
    traverseFast(ast, (node) => {
      if (
        node.type !== 'JSXAttribute' ||
        node.name.name !== 'className' ||
        node.value?.type !== 'StringLiteral'
      )
        return;
      const attr = node.value;
      const raw = code.slice(attr.start! + 1, attr.end! - 1);
      if (raw !== attr.value) return;
      for (const match of raw.matchAll(/\S+/g)) {
        if (findings >= 2000) {
          limited = true;
          return;
        }
        const parts = /^(bg|text|border|p[trblxy]?|m[trblxy]?|gap(?:-[xy])?)-([\w.-]+)$/.exec(
          match[0],
        );
        if (!parts) continue;
        const kind = /^(bg|text|border)$/.test(parts[1]) ? 'color' : 'length';
        const key = 'utility:--' + (kind === 'color' ? 'color' : 'spacing') + '-' + parts[2];
        if (!names?.has(key)) continue;
        const start = attr.start! + 1 + match.index;
        use(
          key,
          location(
            (attr.loc?.start.line ?? 1) + raw.slice(0, match.index).split('\n').length - 1,
            match[0],
            start,
            match[0],
            kind,
            parts[1],
          ),
        );
        findings++;
      }
    });
  }
  while (pending.length && !limited) {
    const folder = pending.pop()!;
    let dir: fs.Dir;
    try {
      dir = fs.opendirSync(path.join(paths.root, folder));
    } catch {
      skipped++;
      continue;
    }
    try {
      for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
        if (++entries > 20000 || findings >= 2000) {
          limited = true;
          break;
        }
        if (
          entry.name.startsWith('.') ||
          /^(node_modules|dist|out|build|coverage|vendor)$/i.test(entry.name)
        )
          continue;
        const file = folder ? folder + '/' + entry.name : entry.name;
        if (entry.isDirectory()) {
          pending.push(file);
          continue;
        }
        if (
          !entry.isFile() ||
          (className && !/\.[jt]sx$/.test(file)) ||
          !(/\.(css|tsx|jsx)$/.test(file) || /^tailwind\.config\.(js|ts)$/.test(file)) ||
          isGeneratedStylesheet(file)
        )
          continue;
        try {
          const absolute = paths.sourceFile(file);
          const size = fs.statSync(absolute).size;
          if (size > 512 * 1024 || size > remaining) {
            skipped++;
            continue;
          }
          remaining -= size;
          const code = fs.readFileSync(absolute, 'utf8');
          if (className) {
            if (code.includes('class')) scan(file, code);
            continue;
          }
          if (
            file.startsWith('tailwind.config.') ||
            (file.endsWith('.css') && (code.includes('--') || code.includes('\\')))
          )
            scan(file, code);
          if (file.endsWith('.css') || (/\.[jt]sx$/.test(file) && code.includes('className')))
            candidates.push([file, code]);
        } catch {
          skipped++;
        }
      }
    } finally {
      dir.closeSync();
    }
  }
  const names = new Set(
    definitions.flatMap((d) => (d.theme ? [d.name, 'utility:' + d.name] : [d.name])),
  );
  const counts = new Map<string, number>();
  for (const d of definitions) counts.set(d.name, (counts.get(d.name) ?? 0) + 1);
  const eligible = definitions.filter(
    (d) =>
      d.id &&
      !d.theme &&
      d.label === ':root' &&
      counts.get(d.name) === 1 &&
      !unavailable.has(d.name),
  );
  for (const d of eligible) names.add('literal:' + literalKey(d.file, d.value));
  // Spend the shared findings budget on definitions first, then matching uses.
  for (const [file, code] of candidates) {
    if (!names.size) break;
    if (findings >= 2000) {
      limited = true;
      break;
    }
    try {
      scan(file, code, names);
    } catch {
      skipped++;
    }
  }
  const uses = Object.fromEntries(references);
  // Group by file and value instead of returning a quadratic list of location/token pairs.
  const choices: Record<string, string[]> = {};
  if (!limited && !skipped)
    for (const d of eligible) (choices[literalKey(d.file, d.value)] ??= []).push(d.id!);
  const migrations =
    limited || skipped
      ? []
      : literals.map((site) => ({ ...site, key: literalKey(site.file, site.value) }));
  return { result: { definitions, uses, limited, skipped, migrations, choices }, targets };
}

export function tokenChange(paths: ProjectPaths, id: string, value: string) {
  const { result, targets } = scanDesignTokens(paths);
  const target = targets.get(id);
  if (
    !target ||
    !(
      result.definitions.some((d) => d.id === id) ||
      Object.values(result.uses).some((list) => list.some((u) => u.id === id))
    )
  )
    throw new Error('Token changed. Reopen Design tokens.');
  if (kindOf(value) !== target.kind)
    throw new Error('Enter a hex color or a non-negative CSS length of the same type.');
  const { file, expectedDigest, start, end, prefix } = target;
  const code = fs.readFileSync(paths.sourceFile(file), 'utf8');
  if (contentDigest(code) !== expectedDigest)
    throw new Error('Source changed. Reopen Design tokens.');
  // Tailwind multiplies the spacing base in calc(), which needs a length even at zero.
  if (
    value === '0' &&
    result.definitions.some(
      (d) => d.id === id && d.theme && d.name === '--spacing' && d.file.endsWith('.css'),
    )
  )
    value = '0px';
  const replacement = prefix ? prefix + '-[' + value + ']' : value;
  return { file, expectedDigest, content: code.slice(0, start) + replacement + code.slice(end) };
}

export function migrationChange(paths: ProjectPaths, id: string, definition: string) {
  const { result, targets } = scanDesignTokens(paths);
  const site = result.migrations.find((item) => item.id === id);
  const token = result.definitions.find((item) => item.id === definition);
  const target = targets.get(id);
  if (!site || !target || !token || !result.choices[site.key]?.includes(definition))
    throw new Error('Token changed. Reopen Design tokens.');
  const { file, expectedDigest, start, end } = target;
  const code = fs.readFileSync(paths.sourceFile(file), 'utf8');
  if (contentDigest(code) !== expectedDigest)
    throw new Error('Source changed. Reopen Design tokens.');
  return {
    file,
    expectedDigest,
    content: code.slice(0, start) + 'var(' + token.name + ')' + code.slice(end),
  };
}
