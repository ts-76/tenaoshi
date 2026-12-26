import { compare, prerelease, valid } from 'semver';
import type { ProjectTechnology } from '@tenaoshi/core';
import data from './release-notes.json' with { type: 'json' };

export type ReleaseCategory = keyof typeof data.headings;
export type ReleaseNote = {
  en: string;
  ja: string;
  prs: number[];
  feature?: string;
  targets?: ProjectTechnology[];
  migration?: true;
};
export type Release = {
  version: string;
  date: string;
  notes: Partial<Record<ReleaseCategory, ReleaseNote[]>>;
};
export const releases = data.releases as Release[];
export const sections = Object.keys(data.headings) as ReleaseCategory[];

export function isRequired(category: ReleaseCategory, note: ReleaseNote) {
  return category === 'breaking' || note.migration === true;
}

export function matchesProject(note: ReleaseNote, technologies: ProjectTechnology[]) {
  return (
    !technologies.length ||
    !note.targets ||
    note.targets.some((target) => technologies.includes(target))
  );
}

export function versionRange(
  releases: Release[],
  running: string,
  requestedTarget: string | undefined,
  channelTarget: string | undefined,
  published: string[] | undefined,
  preview: boolean,
) {
  const source = valid(running);
  const known = new Set(releases.map(({ version }) => version));
  const channel = valid(channelTarget);
  const inChannel = (version: string) => !prerelease(version) || preview;
  const candidates = [...new Set([...known, ...(published ?? []), ...(channel ? [channel] : [])])]
    .filter((version) => inChannel(version) && (!source || compare(version, source) > 0))
    .sort((a, b) => compare(b, a));
  const target =
    requestedTarget && candidates.includes(requestedTarget)
      ? requestedTarget
      : channel && candidates.includes(channel)
        ? channel
        : candidates[0];
  const inRange = (version: string) =>
    inChannel(version) &&
    (!source || compare(version, source) > 0) &&
    (!target || compare(version, target) <= 0);
  // For an unknown starting version, include known changes up to the destination.
  // Without a destination, no numeric interval can be confirmed.
  const included = releases.filter(({ version }) => inRange(version));
  const missing = candidates.filter((version) => inRange(version) && !known.has(version));
  return {
    candidates,
    source,
    target,
    included,
    missing,
    verified: !!source && !!published && (!target || published.includes(target)),
  };
}
