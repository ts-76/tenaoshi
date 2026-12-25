import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import manifest from '../../package.json' with { type: 'json' };
import data from '../../packages/overlay/src/react-editor/release-notes.json' with { type: 'json' };
import {
  renderChangelog,
  renderRelease,
  validateReleaseNotes,
} from '../../scripts/release-notes.mjs';

describe('release notes', () => {
  it('generates both publications from the same dated, bilingual entries', () => {
    const validated = validateReleaseNotes(data, manifest.version);
    const changelog = renderChangelog(validated);
    expect(changelog).toBe(readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8'));
    for (const entry of validated.releases) {
      const body = renderRelease(validated, entry.version);
      expect(body).toContain(`# v${entry.version} · ${entry.date}`);
      expect(changelog).toContain(body.replace(/^#/gm, '##').trimEnd());
      for (const note of Object.values(entry.notes).flat()) {
        expect(body).toContain(note.en);
        expect(body).toContain(note.ja);
        for (const pr of note.prs) {
          expect(body).toContain(`[#${pr}](https://github.com/ts-76/tenaoshi/pull/${pr})`);
        }
      }
    }
  });

  it('rejects missing notes for the package version or a requested tag', () => {
    const validated = validateReleaseNotes(data, manifest.version);
    const withoutCurrent = {
      ...data,
      releases: data.releases.filter(({ version }) => version !== manifest.version),
    };
    expect(() => validateReleaseNotes(withoutCurrent, manifest.version)).toThrow(
      `Missing release notes for v${manifest.version}.`,
    );
    expect(() => renderRelease(validated, '999.0.0')).toThrow(
      'Missing release notes for v999.0.0.',
    );
  });

  it('rejects duplicate releases and incomplete translations', () => {
    const duplicate = { ...data, releases: [data.releases[0], ...data.releases] };
    expect(() => validateReleaseNotes(duplicate, manifest.version)).toThrow('Duplicate release');

    const incomplete = structuredClone(data);
    const note = Object.values(incomplete.releases[0].notes).flat()[0];
    note.ja = '';
    expect(() => validateReleaseNotes(incomplete, manifest.version)).toThrow();
  });
});
