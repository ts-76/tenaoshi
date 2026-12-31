import { componentCompatibility, type ComponentSnapshot } from './component-compatibility.js';
import { diffProjects, type ProjectSnapshot } from './project-diff.js';
import {
  designSystemChangelog,
  migrationGuide,
  releaseNotes,
  type DesignSystemVersion,
} from './versioning.js';
import type { TokenFile } from './export.js';

export type ReleaseSuggestion = {
  version: string | null;
  bump: 'initial' | 'major' | 'minor' | 'patch' | 'none';
  breaking: number;
  additions: number;
  other: number;
  compatibility?: ReturnType<typeof componentCompatibility>;
};

/** Optionally include breaking public component API changes against the latest release. */
export function suggestRelease(
  draft: ProjectSnapshot,
  latest?: DesignSystemVersion,
  components?: { baseline: unknown; current: ComponentSnapshot },
): ReleaseSuggestion {
  const changes = diffProjects(latest?.project ?? { tokens: [], policy: null }, draft);
  let breaking = 0,
    additions = 0;
  for (const change of changes) {
    if (change.breaking) breaking++;
    else if (
      change.kind === 'brand' ||
      (change.kind === 'token' &&
        change.fields.some((f) => f.field === 'level' && f.before === undefined))
    )
      additions++;
  }
  const other = changes.length - breaking - additions;
  if (components && !latest) throw Error('Choose a released version for component comparison.');
  const compatibility =
    components && componentCompatibility(components.baseline, components.current);
  breaking += compatibility?.changes.length ?? 0;
  const counts = { breaking, additions, other, ...(compatibility && { compatibility }) };
  if (!latest) return { ...counts, bump: 'initial', version: '1.0.0' };
  if (latest.version.length > 48 || !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(latest.version))
    throw Error('Use a stable version such as 1.0.0.');
  if (!changes.length && !breaking) return { ...counts, bump: 'none', version: null };
  const bump = breaking ? 'major' : additions ? 'minor' : 'patch';
  const parts = latest.version.split('.').map(BigInt);
  const index = breaking ? 0 : additions ? 1 : 2;
  parts[index]++;
  parts.fill(BigInt(0), index + 1);
  const version = parts.join('.');
  return { ...counts, bump, version: version.length <= 48 ? version : null };
}

/** Include the retained history through the selected release. Only the guide and
 * release notes compare directly against the optionally selected older release. */
export function releaseBundle(
  versions: readonly DesignSystemVersion[],
  baselineVersion?: string,
): TokenFile[] {
  const current = versions.at(-1);
  if (!current) throw Error('Choose at least one snapshot.');
  const previous =
    baselineVersion === undefined
      ? versions.at(-2)
      : versions.slice(0, -1).find((v) => v.version === baselineVersion);
  if (baselineVersion !== undefined && !previous) throw Error('Choose an earlier snapshot.');
  return [
    { name: 'design-system.json', content: JSON.stringify(current.project, null, 2) + '\n' },
    releaseNotes(current, previous),
    designSystemChangelog(versions),
    ...(previous ? [migrationGuide(current, previous)] : []),
    ...(current.componentApi
      ? [
          {
            name: 'component-api.json',
            content: JSON.stringify(current.componentApi, null, 2) + '\n',
          },
        ]
      : []),
    ...(previous?.componentApi && current.componentApi
      ? [
          {
            name: 'component-changes.json',
            content:
              JSON.stringify(
                componentCompatibility(previous.componentApi, current.componentApi),
                null,
                2,
              ) + '\n',
          },
        ]
      : []),
  ];
}
