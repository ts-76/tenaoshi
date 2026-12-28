import { describe, expect, it } from 'vite-plus/test';
import {
  isRequired,
  matchesProject,
  versionRange,
  type Release,
  type ReleaseNote,
} from '../../packages/overlay/src/react-editor/migration-notes.js';

const note = { en: 'Change', ja: '変更', prs: [] };
const bundled: Release[] = ['2.0.0', '1.10.0', '1.9.0'].map((version) => ({
  version,
  date: '2026-12-24',
  notes: { features: [note] },
}));
const published = ['1.9.0', '1.10.0', '1.11.0', '2.0.0', '2.1.0-rc.2', '2.1.0-rc.10'];

describe('migration range', () => {
  it('excludes the running version, includes the target and preserves notes around a history gap', () => {
    const range = versionRange(bundled, '1.9.0', undefined, '2.0.0', published, false);
    expect(range.candidates).toEqual(['2.0.0', '1.11.0', '1.10.0']);
    expect(range.included.map(({ version }) => version)).toEqual(['2.0.0', '1.10.0']);
    expect(range.missing).toEqual(['1.11.0']);
    expect(range.verified).toBe(true);
    const older = versionRange(bundled, '1.9.0', '1.10.0', '2.0.0', published, false);
    expect(older.included.map(({ version }) => version)).toEqual(['1.10.0']);
    expect(older.missing).toEqual([]);
  });

  it('includes preview destinations only with preview enabled and compares numeric identifiers', () => {
    const range = versionRange(bundled, '2.1.0-rc.2', undefined, '2.1.0-rc.10', published, true);
    expect(range.candidates).toEqual(['2.1.0-rc.10']);
    expect(range.missing).toEqual(['2.1.0-rc.10']);
    const stable = versionRange(bundled, '2.1.0-rc.2', undefined, '2.0.0', published, false);
    expect(stable.target).toBeUndefined();
    expect(stable.included).toEqual([]);
  });

  it('orders displayed releases and destinations the same way after a backport', () => {
    const lateBackport = [
      { ...bundled[1], date: '2026-12-26' },
      { ...bundled[0], date: '2026-12-25' },
    ];
    const range = versionRange(lateBackport, '1.9.0', undefined, '2.0.0', published, false);
    expect(range.candidates).toEqual(['2.0.0', '1.11.0', '1.10.0']);
    expect(range.included.map(({ version }) => version)).toEqual(['2.0.0', '1.10.0']);
    expect(lateBackport.map(({ version }) => version)).toEqual(['1.10.0', '2.0.0']);
  });

  it('retains known notes when publication history or the source version is unavailable', () => {
    const offline = versionRange(bundled, '1.9.0', undefined, undefined, undefined, false);
    expect(offline.included.map(({ version }) => version)).toEqual(['2.0.0', '1.10.0']);
    expect(offline.verified).toBe(false);
    const unknown = versionRange(bundled, 'unknown', undefined, '2.0.0', published, false);
    expect(unknown.included).toEqual(bundled);
    expect(unknown.verified).toBe(false);
    const incomplete = versionRange(bundled, '1.9.0', undefined, '2.0.0', ['1.10.0'], false);
    expect(incomplete.included).toEqual(offline.included);
    expect(incomplete.verified).toBe(false);
  });
});

describe('project relevance', () => {
  it('matches any stated target and keeps general notes and all notes for unknown projects', () => {
    const targeted: ReleaseNote = { ...note, targets: ['vite', 'tailwind'] };
    expect(matchesProject(targeted, new Set(['tailwind']))).toBe(true);
    expect(matchesProject(targeted, new Set(['next']))).toBe(false);
    expect(matchesProject(targeted, new Set([]))).toBe(true);
    expect(matchesProject(note, new Set(['next']))).toBe(true);
  });

  it('marks breaking changes and migrations as required even with unrelated targets', () => {
    const targeted: ReleaseNote = { ...note, targets: ['next'] };
    expect(isRequired('breaking', targeted)).toBe(true);
    expect(isRequired('security', { ...targeted, migration: true })).toBe(true);
    expect(isRequired('security', targeted)).toBe(false);
  });
});
