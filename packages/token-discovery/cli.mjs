#!/usr/bin/env node
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import {
  auditAccessibility,
  fileHealth,
  componentSnapshot,
  migrateTokenReferences,
  organizeTokens,
  checkDesignSystem,
  compareCiSummaries,
  ciComparisonMarkdown,
  adoptionReport,
  componentCatalog,
  componentMarkdown,
  auditTokens,
  tokenBaseline,
  tokenHealth,
  compareTokenBaselines,
} from './dist/index.js';

export function* sources(root, moduleFiles) {
  const pending = [root];
  let remaining = 16 * 1024 * 1024,
    entries = 0;
  while (pending.length) {
    const path = pending.pop();
    if (++entries > 20000) throw Error('Source entry limit exceeded.');
    const stat = lstatSync(path);
    if (moduleFiles && !stat.isDirectory())
      moduleFiles.add(relative(process.cwd(), path).split(sep).join('/'));
    if (stat.isDirectory()) {
      for (const name of readdirSync(path).sort().reverse()) {
        if (name.startsWith('.') || /^(node_modules|dist|out|build|coverage|vendor)$/i.test(name))
          continue;
        pending.push(join(path, name));
      }
    } else if (
      stat.isFile() &&
      /\.(s?css|[jt]sx|vue|astro|svelte)$/i.test(path) &&
      !/\.(?:min|generated)\.css$/i.test(path)
    ) {
      if (stat.size > 512 * 1024 || (remaining -= stat.size) < 0)
        throw Error('Source size limit exceeded at ' + path);
      const bytes = readFileSync(path);
      const code = bytes.toString('utf8');
      if (!bytes.equals(Buffer.from(code))) throw Error('Invalid UTF-8 at ' + path);
      yield { file: relative(process.cwd(), path).split(sep).join('/'), code };
    }
  }
}

function tokenChecks({ covered, total, minimum, health, minHealth }) {
  return [
    {
      name: 'Token coverage',
      passed: covered * 100 >= minimum * total,
      percent: (100 * covered) / total,
      minimum,
      covered,
      total,
    },
    { name: 'Token health', passed: health >= minHealth, score: health, minimum: minHealth },
  ];
}

function guidance(checks) {
  const notes = [];
  const coverage = checks.find((c) => c.name === 'Token coverage');
  if (coverage?.minimum === 0 && coverage.covered === 0)
    notes.push(
      'Coverage passes at 0% because the minimum is 0%. Set --min-coverage to require adoption.',
    );
  const fails = (name) => checks.some((c) => c.name === name && !c.passed);
  if (fails('Token health') || fails('File health'))
    notes.push(
      'Health gives half credit for matching literals and full credit for registered references in the correct category.',
    );
  if (fails('Token coverage') || fails('Token health') || fails('File health'))
    notes.push(
      'Use the local audit findings to replace matching literals with suggested tokens and check unknown or mismatched references.',
    );
  if (fails('Token policy violations'))
    notes.push(
      'Review token naming, deprecated references and expired exceptions in the local audit.',
    );
  if (fails('Token drift'))
    notes.push(
      'Compare the local audit with the baseline and address new findings or falling coverage and health.',
    );
  if (notes.length) console.log('\n' + notes.map((note) => '- ' + note).join('\n'));
}

// Only fixed labels and aggregate metrics are safe to append to a shared job summary.
function printSummary(checks, json, baseFile) {
  const passed = checks.every((check) => check.passed);
  if (baseFile) {
    let base;
    try {
      base = JSON.parse(read(baseFile));
    } catch {
      throw Error('Cannot read base CI summary. Use --ci --json output.');
    }
    const head = { passed, checks };
    if (json)
      console.log(JSON.stringify({ ...head, comparison: compareCiSummaries(base, head) }, null, 2));
    else process.stdout.write(ciComparisonMarkdown(base, head));
  } else if (json) console.log(JSON.stringify({ passed, checks }, null, 2));
  else {
    console.log('## Design system • ' + (passed ? 'Pass' : 'Fail') + '\n');
    console.log('| Check | Result | Metrics |\n| --- | --- | --- |');
    for (const { name, passed, ...metrics } of checks) {
      const details = Object.entries(metrics)
        .filter(([, value]) => value != null)
        .map(
          ([key, value]) =>
            key.replace(/[A-Z]/g, (letter) => ' ' + letter.toLowerCase()) +
            ' ' +
            (typeof value === 'number' && !Number.isInteger(value) ? value.toFixed(4) : value),
        )
        .join(' · ');
      console.log('| ' + name + ' | ' + (passed ? 'Pass' : 'Fail') + ' | ' + details + ' |');
    }
  }
  if (!json) guidance(checks);
  return passed ? 0 : 1;
}

export const read = (path) => {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 512 * 1024) throw Error('Expected a JSON file up to 512 KiB.');
  return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path));
};

// Both codemods preserve the original line count.
export function migrationPatch(inputs, changes) {
  const originals = new Map(inputs.map((s) => [s.file, s.css]));
  const output = [];
  for (const { file, css } of changes) {
    if (/[\\"\p{Cc}]/u.test(file) || file.startsWith('/') || file.split('/').includes('..'))
      throw Error('Patch requires safe paths within the working directory.');
    const lines = (text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
    const before = lines(originals.get(file)),
      after = lines(css);
    if (before.length !== after.length) throw Error('Unexpected line count change.');
    const hunks = [];
    for (let i = 0; i < after.length; i++) {
      if (before[i] === after[i]) continue;
      const start = Math.max(0, i - 3),
        end = Math.min(after.length, i + 4);
      if (hunks.length && hunks.at(-1).end >= start) hunks.at(-1).end = end;
      else hunks.push({ start, end });
    }
    output.push('--- a/' + file + '\t\n+++ b/' + file + '\t\n');
    function emit(prefix, line) {
      output.push(prefix + line);
      if (!line.endsWith('\n')) output.push('\n\\ No newline at end of file\n');
    }
    for (const { start, end } of hunks) {
      const range = start + 1 + ',' + (end - start);
      output.push('@@ -' + range + ' +' + range + ' @@\n');
      for (let i = start; i < end; i++) {
        if (before[i] === after[i]) emit(' ', before[i]);
        else {
          emit('-', before[i]);
          emit('+', after[i]);
        }
      }
    }
  }
  return output.join('');
}

export function runAudit(args, command) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      rules: { type: 'string' },
      'component-snapshot': { type: 'boolean' },
      'component-baseline': { type: 'string' },
      'min-file-health': { type: 'string' },
      'migrate-vars': { type: 'string' },
      'component-rules': { type: 'string' },
      project: { type: 'string' },
      'previous-project': { type: 'string' },
      'adoption-snapshot': { type: 'boolean' },
      'adoption-baseline': { type: 'string' },
      'min-adoption': { type: 'string' },
      'min-coverage': { type: 'string' },
      'min-health': { type: 'string' },
      baseline: { type: 'string' },
      snapshot: { type: 'boolean' },
      report: { type: 'boolean' },
      accessibility: { type: 'boolean' },
      components: { type: 'boolean' },
      ci: { type: 'boolean' },
      'compare-ci': { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (command === 'ci') values.ci = true;
  if (command === 'components') values.components = true;
  if (command && (values['migrate-vars'] !== undefined || (command === 'audit' && values.ci)))
    throw Error('Use the matching tenaoshi-design subcommand.');
  if (values.help) {
    console.log(
      'tenaoshi-token-audit [directory] [--rules token-audit.json] [--min-coverage 0..100] [--min-health 0..100] [--snapshot | --baseline file] [--components | --accessibility] [--report | --json]\n' +
        'tenaoshi-token-audit [directory] --ci [--compare-ci base.json] [--rules file] [--min-file-health 0..100] [--min-coverage 0..100] [--min-health 0..100] [--baseline file] [--accessibility] [design checks below] [--json]\n' +
        'tenaoshi-token-audit [directory] --component-snapshot | --component-baseline file [--ci] [--json]\n' +
        'tenaoshi-token-audit [directory] --migrate-vars replacements.json [--json]\n' +
        'tenaoshi-token-audit [directory] --adoption-snapshot\n' +
        'tenaoshi-token-audit [directory] [--project file --previous-project file] [--component-rules file] [--min-adoption 0..100] [--adoption-baseline file] [--json]',
    );
    return 0;
  }
  const threshold = (raw, fallback) => {
    if (raw === undefined) return fallback;
    if (!/^\d+(\.\d+)?$/.test(raw) || Number(raw) > 100)
      throw Error('Invalid threshold. See --help.');
    return Number(raw);
  };
  if (
    positionals.length > 1 ||
    (values['compare-ci'] !== undefined && (!values.ci || !values['compare-ci'])) ||
    (!values.ci && values['min-file-health'] !== undefined) ||
    (values.report && (values.components || values.json || values.snapshot)) ||
    values.baseline === '' ||
    (values.snapshot &&
      (values.baseline ||
        values['min-coverage'] !== undefined ||
        values['min-health'] !== undefined))
  )
    throw Error('Invalid arguments. See --help.');
  const designFlags = [
    'component-baseline',
    'adoption-snapshot',
    'adoption-baseline',
    'min-adoption',
    'project',
    'previous-project',
    'component-rules',
  ];
  const design = designFlags.some((key) => values[key] !== undefined);
  const root = resolve(positionals[0] ?? '.');
  if (
    values.ci &&
    (values.report || values.components || values.snapshot || values['adoption-snapshot'])
  )
    throw Error('Invalid arguments. See --help.');
  if (values['component-snapshot'] || values['migrate-vars'] !== undefined) {
    const mode = values['component-snapshot'] ? 'component-snapshot' : 'migrate-vars';
    if (Object.keys(values).some((k) => k !== mode && k !== 'json'))
      throw Error('Invalid arguments. See --help.');
    if (mode === 'component-snapshot') {
      const data = JSON.stringify(componentSnapshot(componentCatalog(sources(root))), null, 2);
      if (Buffer.byteLength(data) + 1 > 512 * 1024)
        throw Error('Component snapshot exceeds 512 KiB.');
      console.log(data);
    } else {
      const inputs = [...sources(root)]
        .filter((s) => /\.css$/i.test(s.file))
        .map(({ file, code }) => ({ file, css: code }));
      const migration = migrateTokenReferences(inputs, JSON.parse(read(values[mode])));
      if (values.json) console.log(JSON.stringify(migration, null, 2));
      else process.stdout.write(migrationPatch(inputs, migration.files));
    }
    return 0;
  }
  const files = design || values.ci ? [...sources(root)] : undefined;
  let result;
  if (design) {
    const capture = values['adoption-snapshot'];
    const projects = values.project !== undefined || values['previous-project'] !== undefined;
    const adoption =
      capture || values['min-adoption'] !== undefined || values['adoption-baseline'] !== undefined;
    if (
      Object.keys(values).some(
        (key) =>
          key !== 'json' &&
          !(
            values.ci &&
            [
              'ci',
              'compare-ci',
              'rules',
              'min-coverage',
              'min-health',
              'min-file-health',
              'baseline',
              'accessibility',
            ].includes(key)
          ) &&
          (!designFlags.includes(key) || (capture && key !== 'adoption-snapshot')),
      ) ||
      (projects && (!values.project || !values['previous-project'])) ||
      values['component-baseline'] === '' ||
      values['component-rules'] === '' ||
      values['adoption-baseline'] === ''
    )
      throw Error('Invalid arguments. See --help.');
    const rules = values['component-rules'];
    const api = values['component-baseline'];
    const catalog = adoption || rules || api ? componentCatalog(files) : undefined;
    result = checkDesignSystem({
      compatibility: api ? { catalog, baseline: JSON.parse(read(api)) } : undefined,
      components: rules ? { catalog, rules: JSON.parse(read(rules)) } : undefined,
      projects: projects
        ? {
            plan: organizeTokens(files, { maxOccurrences: 20000 }),
            current: read(values.project),
            previous: read(values['previous-project']),
          }
        : undefined,
      adoption: adoption
        ? {
            catalog,
            minimum: threshold(values['min-adoption'], 0),
            baseline: values['adoption-baseline']
              ? JSON.parse(read(values['adoption-baseline']))
              : undefined,
          }
        : undefined,
    });
    if (!values.ci) {
      console.log(JSON.stringify(capture ? result.adoption.snapshot : result, null, 2));
      return result.passed ? 0 : 1;
    }
  }
  if (values.ci) {
    const checks = [];
    if (result?.componentBreaks) {
      const total = result.componentBreaks.length;
      checks.push({
        name: 'Component API breaks',
        passed: !total,
        total,
        uncheckedProps: result.uncheckedProps,
      });
    }
    if (result?.governance) {
      const { total, partialApis } = result.governance;
      checks.push({ name: 'Component violations', passed: !total, total, partialApis });
    }
    if (values.project) {
      const total = result.breaking.length;
      checks.push({ name: 'Breaking changes', passed: !total, total });
    }
    if (result?.adoption) {
      const { percent, minimum, previousPercent, regressed, belowMinimum } = result.adoption;
      checks.push({
        name: 'Component adoption',
        passed: !regressed && !belowMinimum,
        percent,
        minimum,
        previousPercent,
        regressed,
        ...(result.adoption.snapshot.version === 2 ? { templates: true } : {}),
      });
    }
    if (values.accessibility) {
      const audit = auditAccessibility(files);
      if (audit.skipped || audit.limited) throw Error('Incomplete accessibility scan.');
      const total = audit.findings.filter((f) => f.issue === 'contrast').length;
      checks.push({
        name: 'Contrast failures',
        passed: !total,
        total,
        checked: audit.checked,
        unresolved: audit.unresolved,
      });
    }
    if (
      !checks.length ||
      ['rules', 'baseline', 'min-coverage', 'min-health', 'min-file-health'].some(
        (key) => values[key] !== undefined,
      )
    ) {
      const tokenResult = tokenCheck(files);
      const { report, drift, violations } = tokenResult;
      checks.push(...tokenChecks(tokenResult), {
        name: 'Token policy violations',
        passed: !violations.length,
        total: violations.length,
      });
      if (values['min-file-health'] !== undefined) {
        const { minimum, scores, belowMinimum } = fileHealth(
          report,
          threshold(values['min-file-health'], 0),
        );
        checks.push({
          name: 'File health',
          passed: !belowMinimum,
          minimum,
          lowest: scores[0].score,
          belowMinimum,
          measured: scores.length,
        });
      }
      if (drift)
        checks.push({
          name: 'Token drift',
          passed: !drift.regressed,
          added: drift.added.length,
          resolved: drift.resolved.length,
          coverageDelta: drift.coverageDelta,
          healthDelta: drift.healthDelta,
        });
    }
    return printSummary(checks, values.json, values['compare-ci']);
  }
  if (values.accessibility) {
    if (
      values.components ||
      values.report ||
      values.baseline ||
      values.snapshot ||
      values['min-health'] !== undefined ||
      values['min-coverage'] !== undefined
    )
      throw Error('Invalid arguments. See --help.');
    const result = auditAccessibility(sources(root));
    console.log(JSON.stringify(result, null, 2));
    return result.limited || result.skipped
      ? 2
      : result.findings.some((f) => f.issue === 'contrast')
        ? 1
        : 0;
  }
  if (values.components) {
    if (
      values.snapshot ||
      values.baseline ||
      values['min-coverage'] !== undefined ||
      values['min-health'] !== undefined
    )
      throw Error('Invalid arguments. See --help.');
    const catalog = componentCatalog(sources(root));
    console.log(values.json ? JSON.stringify(catalog) : componentMarkdown(catalog));
    return catalog.skipped || catalog.limited ? 2 : 0;
  }
  function tokenCheck(inputs) {
    const minimum = threshold(
      values['min-coverage'],
      values.report ||
        values.baseline ||
        values['min-health'] !== undefined ||
        values['min-file-health'] !== undefined
        ? 0
        : 100,
    );
    const minHealth = threshold(values['min-health'], 0);
    const rules = JSON.parse(readFileSync(values.rules ?? 'token-audit.json', 'utf8'));
    const report = auditTokens(inputs, rules, {
      maxOccurrences: 20000,
    });
    const { covered, total } = report.coverage;
    if (
      !values.ci &&
      values.json &&
      !values.snapshot &&
      (report.skipped || report.limited || !total)
    )
      console.log(JSON.stringify({ ...report, health: null, drift: null }));
    const snapshot = tokenBaseline(report);
    const violations = report.governance?.violations ?? [];
    const drift = values.baseline
      ? compareTokenBaselines(JSON.parse(readFileSync(values.baseline, 'utf8')), snapshot)
      : undefined;
    const health = tokenHealth(snapshot);
    return {
      report,
      snapshot,
      covered,
      total,
      health,
      drift,
      violations,
      minimum,
      minHealth,
    };
  }
  const tokenResult = tokenCheck(sources(root));
  const { report, snapshot, covered, total, health, drift, violations } = tokenResult;
  const [coverageCheck, healthCheck] = tokenChecks(tokenResult);
  if (!values.json && report.governance) {
    console.error(
      'Policy violations: ' + violations.length + ' · waived: ' + report.governance.waived,
    );
    for (const issue of violations) console.error(JSON.stringify(issue));
  }
  if (values.snapshot) {
    console.log(JSON.stringify(snapshot, null, 2));
    return violations.length ? 1 : 0;
  }
  if (values.report) console.log(adoptionReport(snapshot, drift));
  else if (values.json) console.log(JSON.stringify({ ...report, health, drift }));
  else {
    const verdict = (check) => (check.passed ? 'Pass' : 'Fail');
    console.log(
      'Coverage ' +
        Number(coverageCheck.percent.toFixed(4)) +
        '% (' +
        covered +
        '/' +
        total +
        ') · minimum ' +
        coverageCheck.minimum +
        '% · ' +
        verdict(coverageCheck),
    );
    console.log(
      'Health ' +
        health.toFixed(2) +
        '/100 · minimum ' +
        healthCheck.minimum +
        ' · ' +
        verdict(healthCheck),
    );
    if (drift)
      console.log(
        'Drift +' +
          drift.added.length +
          ' / -' +
          drift.resolved.length +
          ' · Coverage Δ ' +
          drift.coverageDelta.toFixed(2) +
          ' pp · Health Δ ' +
          drift.healthDelta.toFixed(2),
      );
    for (const f of drift?.added ?? report.findings) {
      console.log(
        JSON.stringify(f.file) +
          ':' +
          f.line +
          ':' +
          f.column +
          ' ' +
          f.issue +
          ' ' +
          f.property +
          ' ' +
          JSON.stringify(f.value) +
          (f.suggestions?.length ? ' → ' + f.suggestions.join(', ') : ''),
      );
    }
    guidance([
      coverageCheck,
      healthCheck,
      { name: 'Token policy violations', passed: !violations.length },
      { name: 'Token drift', passed: !drift?.regressed },
    ]);
  }
  return violations.length || drift?.regressed || !coverageCheck.passed || !healthCheck.passed
    ? 1
    : 0;
}
if (import.meta.main)
  try {
    process.exitCode = runAudit(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
