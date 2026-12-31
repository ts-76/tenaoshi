import { validateComponentSnapshot, type ComponentSnapshot } from './component-compatibility.js';
import type { TokenFile } from './export.js';
import type { TokenPlan } from './organize.js';
import { exportProject, type DesignSystemProject } from './project.js';
import { diffProjects, type ProjectChange, type ProjectSnapshot } from './project-diff.js';

export type DesignSystemVersion = {
  version: string;
  createdAt: string;
  project: DesignSystemProject;
  componentApi?: ComponentSnapshot;
  componentApiSkipped?: 'incomplete' | 'size';
};

function parts(version: string) {
  if (
    typeof version !== 'string' ||
    version.length > 48 ||
    !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(version)
  )
    throw Error('Use a stable version such as 1.0.0.');
  return version.split('.').map(BigInt);
}

function check(version: string, previous?: DesignSystemVersion) {
  const next = parts(version);
  if (!previous) return;
  const last = parts(previous.version);
  const i = next.findIndex((value, index) => value !== last[index]);
  if (i < 0 || next[i] < last[i]) throw Error('Choose a version higher than the latest snapshot.');
}

/** Snapshot the full project without retaining mutable draft references. */
export function createVersion(
  plan: TokenPlan,
  draft: ProjectSnapshot,
  version: string,
  previous?: DesignSystemVersion,
  componentApi?: ComponentSnapshot,
): DesignSystemVersion {
  check(version, previous);
  const file = exportProject(plan, draft.tokens, draft.policy, draft.brands);
  const snapshot: DesignSystemVersion = {
    version,
    createdAt: new Date().toISOString(),
    project: JSON.parse(file.content),
  };
  if (componentApi) {
    validateComponentSnapshot(componentApi);
    snapshot.componentApi = structuredClone(componentApi);
  }
  return snapshot;
}

export function releaseNotes(
  current: DesignSystemVersion,
  previous?: DesignSystemVersion,
): TokenFile {
  check(current.version, previous);
  const changes = changesSince(current, previous);
  const lines = ['# Design system ' + current.version, ''];
  if (previous) lines.push('Compared with ' + previous.version, '');
  lines.push(...changeLines(changes));
  return { name: 'release-' + current.version + '.md', content: markdown(lines) };
}

function changesSince(current: DesignSystemVersion, previous?: DesignSystemVersion) {
  return diffProjects(previous?.project ?? { tokens: [], policy: null }, current.project);
}

function markdown(lines: string[]) {
  return lines.map((line) => line.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ')).join('\n');
}

function changeLines(changes: ProjectChange[], heading = '##') {
  const lines = [
    changes.length + ' changes · ' + changes.filter((c) => c.breaking).length + ' breaking',
    '',
  ];
  // Indented code blocks keep project-controlled labels and values inert in Markdown.
  // Do not include governance exception paths and reasons in a shared release file.
  for (const breaking of [true, false]) {
    const group = changes.filter((c) => c.breaking === breaking);
    if (!group.length) continue;
    lines.push(heading + (breaking ? ' Breaking changes' : ' Other changes'), '');
    for (const { brand, token, kind, fields } of group) {
      lines.push('    ' + brand + ' · ' + (token ?? kind));
      if (kind !== 'policy')
        for (const { field, before, after } of fields)
          lines.push('      ' + field + ' · ' + (before ?? '∅') + ' → ' + (after ?? '∅'));
      lines.push('');
    }
  }
  return lines;
}

/** Supply retained snapshots in ascending order. The first is a baseline, not necessarily the first release. */
export function designSystemChangelog(versions: readonly DesignSystemVersion[]): TokenFile {
  if (!versions.length) throw Error('Choose at least one snapshot.');
  const lines = ['# Design system changelog', ''];
  for (let i = versions.length - 1; i >= 0; i--) {
    const current = versions[i];
    const previous = versions[i - 1];
    check(current.version, previous);
    lines.push(
      '## ' + current.version,
      '',
      previous
        ? 'Compared with ' + previous.version
        : 'Earliest included snapshot, compared with an empty project.',
      '',
      ...changeLines(changesSince(current, previous), '###'),
    );
  }
  return { name: 'CHANGELOG.md', content: markdown(lines) };
}

function guidance(change: ProjectChange) {
  switch (change.kind) {
    case 'active':
      return 'Check the new default brand and pin the previous brand where needed.';
    case 'brand':
      return change.breaking
        ? 'Switch consumers of the removed brand to a supported brand before upgrading.'
        : 'Verify the new brand in both color modes.';
    case 'policy':
      return 'Refresh audit rules and review exceptions locally before running CI.';
    case 'token': {
      const level = change.fields.find((field) => field.field === 'level');
      if (level && !level.after)
        return 'Replace references to this removed token in CSS, code and aliases before upgrading.';
      if (change.breaking)
        return 'Check the new token category and typography fields. Update incompatible properties and aliases.';
      if (level && !level.before) return 'Regenerate token exports before adopting the new name.';
      return 'Check affected styles and aliases in light and dark modes.';
    }
  }
}

export function migrationGuide(
  current: DesignSystemVersion,
  previous: DesignSystemVersion,
): TokenFile {
  check(current.version, previous);
  const changes = changesSince(current, previous);
  const lines = ['# Migration from ' + previous.version + ' to ' + current.version, ''];
  if (!changes.length) lines.push('No project changes detected.', '');
  for (const breaking of [true, false]) {
    const group = changes.filter((c) => c.breaking === breaking);
    if (!group.length) continue;
    lines.push(breaking ? '## Before upgrading' : '## Review during upgrade', '');
    for (const change of group) {
      lines.push(
        '    ' + change.brand + ' · ' + (change.token ?? change.kind),
        '',
        guidance(change),
        '',
      );
      if (change.kind === 'policy') {
        const project = current.project;
        const brands = project.version === 2 ? project.brands : null;
        const target =
          change.brand === (brands?.active ?? 'Default')
            ? project
            : brands?.others.find((b) => b.name === change.brand);
        for (const [token, replacement] of Object.entries(target?.policy?.deprecated ?? {}))
          lines.push('    Replace ' + token + ' → ' + replacement);
        lines.push('');
      } else {
        for (const field of change.fields)
          lines.push(
            '    ' + field.field + ' · ' + (field.before ?? '∅') + ' → ' + (field.after ?? '∅'),
          );
        lines.push('');
      }
    }
  }
  return {
    name: 'migration-' + previous.version + '-to-' + current.version + '.md',
    content: markdown(lines),
  };
}
