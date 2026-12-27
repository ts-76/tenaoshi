import { useState, type ReactNode } from 'react';
import type { ProjectTechnology, UpdateReport } from '@tenaoshi/core';
import { useLanguage } from './language.js';
import {
  isRequired,
  matchesProject,
  releases,
  sections,
  versionRange,
  type ReleaseNote,
} from './migration-notes.js';
import data from './release-notes.json' with { type: 'json' };

const technologies: Record<ProjectTechnology, string> = {
  vite: 'Vite',
  astro: 'Astro',
  next: 'Next.js',
  tailwind: 'Tailwind',
  mcp: 'MCP',
};

const labels = {
  en: {
    target: 'Update to',
    running: 'Running',
    unknownSource: 'The running version could not be compared. Review all listed required changes.',
    noTarget: 'No newer version is known.',
    localBuild: 'The running build may differ from the published release.',
    previous: 'The published version list is from a previous check.',
    previousNotes: 'Some release notes are from a previous check.',
    unverified: 'Could not verify that the release history is complete.',
    missing: 'Release notes unavailable',
    required: 'Required changes',
    restart: 'Restart after updating',
    restartSteps:
      'Stop and start the app’s development server. If you start Tenaoshi separately, stop and start it again too.',
    restartPending: 'Restart the processes to load the installed build.',
    detected: 'Local signals',
    mcpConfig: 'MCP configuration file',
    unverifiedTechnology: 'Unverified',
    all: 'Show all changes',
    changes: 'Other changes',
    noChanges: 'No other matching changes in the release notes.',
  },
  ja: {
    target: '更新先',
    running: '実行中',
    unknownSource: '実行中の版と比較できません。表示されている必須の変更を確認してください。',
    noTarget: '更新先の候補を確認できません。',
    localBuild: '実行中のビルドは公開版と内容が異なる場合があります。',
    previous: '公開版一覧は前回確認時の結果です。',
    previousNotes: '一部のリリースノートは前回取得した内容です。',
    unverified: 'リリース履歴に欠落がないか確認できません。',
    missing: 'リリースノートを確認できない版',
    required: '必須の変更',
    restart: '更新後の再起動',
    restartSteps:
      'アプリの開発サーバーを停止して起動し直してください。Tenaoshi を別に起動している場合は、そちらも停止して起動し直してください。',
    restartPending: '導入済みのビルドを使うには再起動してください。',
    detected: 'ローカルで検出',
    mcpConfig: 'MCP 設定ファイル',
    unverifiedTechnology: '利用状況を未確認',
    all: 'すべての変更を表示',
    changes: 'その他の変更',
    noChanges: 'リリースノートに該当する変更はありません。',
  },
};

function MigrationStatus({
  range,
  report,
  failed,
}: {
  range: ReturnType<typeof versionRange>;
  report?: UpdateReport;
  failed: boolean;
}) {
  const t = labels[useLanguage()];
  const history = report?.history;
  const publishedNotes = report?.releaseNotes;
  return (
    <div role="status" className="migration-status">
      {!range.source && <p>{t.unknownSource}</p>}
      {report?.running?.clean === false && <p>{t.localBuild}</p>}
      {!range.target && <p>{t.noTarget}</p>}
      {history?.value && (history.previous || failed) && <p>{t.previous}</p>}
      {!!publishedNotes?.value?.length && (publishedNotes.previous || failed) && (
        <p>{t.previousNotes}</p>
      )}
      {(!range.verified || history?.previous || failed) && <p>{t.unverified}</p>}
      {range.missing.length > 0 && (
        <p>
          {t.missing} · {range.missing.map((version) => `v${version}`).join(', ')}
        </p>
      )}
    </div>
  );
}

export function MigrationGuide({
  runningVersion,
  report,
  preview,
  failed,
  renderNote,
}: {
  runningVersion: string;
  report?: UpdateReport;
  preview: boolean;
  failed: boolean;
  renderNote: (note: ReleaseNote) => ReactNode;
}) {
  const language = useLanguage();
  const t = labels[language];
  const [requestedTarget, setTarget] = useState<string>();
  const [showAll, setShowAll] = useState(false);
  const channel = preview ? report?.next : report?.latest;
  const running = report?.running?.version ?? runningVersion;
  const history = report?.history;
  const publishedNotes = report?.releaseNotes;
  const bundledVersions = new Set(releases.map(({ version }) => version));
  const availableNotes = [
    ...releases,
    ...(publishedNotes?.value ?? []).filter(({ version }) => !bundledVersions.has(version)),
  ];
  const range = versionRange(
    availableNotes,
    running,
    requestedTarget,
    channel?.value?.version,
    history?.value,
    preview,
  );
  const detected = report?.projectTechnologies ?? [];
  const detectedIds = new Set(detected);
  const unverified = (Object.keys(technologies) as ProjectTechnology[]).filter(
    (technology) => !detectedIds.has(technology) || technology === 'mcp',
  );
  const critical = range.included
    .map(({ version, notes }) => ({
      version,
      entries: sections.flatMap((section) =>
        (notes[section] ?? []).filter((note) => isRequired(section, note)),
      ),
    }))
    .filter(({ entries }) => entries.length);
  const other = range.included.flatMap(({ version, notes }) => {
    const groups = sections.flatMap((section) => {
      const entries = (notes[section] ?? []).filter(
        (note) => !isRequired(section, note) && (showAll || matchesProject(note, detectedIds)),
      );
      return entries.length ? [{ section, entries }] : [];
    });
    return groups.length ? [{ version, groups }] : [];
  });

  return (
    <div className="migration-guide">
      <div className="whats-new-version">
        <span>
          {t.running} · {range.source ? `v${running}` : '—'}
        </span>
        {range.target && (
          <label>
            {t.target}
            <select value={range.target} onChange={(event) => setTarget(event.target.value)}>
              {range.candidates.map((version) => (
                <option key={version} value={version}>
                  v{version}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <MigrationStatus range={range} report={report} failed={failed} />
      <section className="migration-required" aria-label={t.required}>
        {critical.length > 0 && <h3>{t.required}</h3>}
        {critical.map(({ version, entries }) => (
          <div key={version}>
            <h4>v{version}</h4>
            <ul>
              {entries.map((note) => (
                <li key={note.en}>{renderNote(note)}</li>
              ))}
            </ul>
          </div>
        ))}
        <h3>{t.restart}</h3>
        {report?.restart === 'pending' && <p>{t.restartPending}</p>}
        <p>{t.restartSteps}</p>
      </section>
      <section aria-label={t.changes}>
        <h3>{t.changes}</h3>
        {detected.length > 0 && (
          <p className="migration-status">
            {t.detected} ·{' '}
            {detected.map((id) => (id === 'mcp' ? t.mcpConfig : technologies[id])).join(', ')}
          </p>
        )}
        {unverified.length > 0 && (
          <p className="migration-status">
            {t.unverifiedTechnology} · {unverified.map((id) => technologies[id]).join(', ')}
          </p>
        )}
        <label className="migration-filter">
          <input
            type="checkbox"
            checked={showAll || !detected.length}
            disabled={!detected.length}
            onChange={(event) => setShowAll(event.target.checked)}
          />
          {t.all}
        </label>
        {other.length === 0 && <p>{t.noChanges}</p>}
        {other.map(({ version, groups }) => (
          <div key={version}>
            <h4>v{version}</h4>
            {groups.map(({ section, entries }) => (
              <div key={section}>
                <h5>{data.headings[section][language]}</h5>
                <ul>
                  {entries.map((note) => (
                    <li key={note.en}>{renderNote(note)}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ))}
      </section>
    </div>
  );
}
