import { useCallback, useEffect, useRef, useState } from 'react';
import type { CheckResult, UpdateReport } from '@tenaoshi/core';
import { useLanguage } from './language.js';
import './update-notice.css';

const autoKey = 'tenaoshi.updates.auto';
const previewKey = 'tenaoshi.updates.preview';
const endpoint = '/__tenaoshi/api/updates';

const labels = {
  en: {
    title: 'Updates',
    running: 'Running build',
    installed: 'Installed in this app',
    local: 'Local build',
    unavailable: 'Unverified',
    missing: 'No release on this channel',
    previous: 'Previous result',
    checked: 'Last checked',
    check: 'Check now',
    checking: 'Checking…',
    failure: 'The update check could not reach the editor server.',
    auto: 'Check automatically',
    preview: 'Use preview channel (next)',
    restart: {
      pending: 'Restart required',
      current: 'Running the installed build',
      unknown: 'Running and installed builds cannot be compared',
    },
    update: {
      available: 'Update available',
      current: 'Up to date on this channel',
      ahead: 'Installed version is ahead of this channel',
      unknown: 'Cannot compare with this channel',
    },
    main: {
      ahead: 'Unpublished changes',
      same: 'Matches the latest release',
      unknown: 'Cannot compare with the latest release',
    },
  },
  ja: {
    title: '更新状況',
    running: '実行中のビルド',
    installed: 'このアプリの導入済み版',
    local: 'ローカルビルド',
    unavailable: '未確認',
    missing: 'このチャネルに公開版はありません',
    previous: '前回の結果',
    checked: '最終確認',
    check: '今すぐ確認',
    checking: '確認中…',
    failure: 'エディターサーバーに接続できませんでした。',
    auto: '自動で確認する',
    preview: 'プレビュー版（next）を使う',
    restart: {
      pending: '再起動待ち',
      current: '導入済みのビルドで実行中',
      unknown: '実行中と導入済みのビルドは比較不能',
    },
    update: {
      available: '更新できます',
      current: '選択したチャネルの最新版です',
      ahead: '導入済み版が選択したチャネルより新しいです',
      unknown: '選択したチャネルとの比較不能',
    },
    main: {
      ahead: '未公開の変更あり',
      same: '公開最新版と同じコミット',
      unknown: '公開最新版との比較不能',
    },
  },
};

function preference(key: string, fallback: boolean) {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : value === '1';
  } catch {
    return fallback;
  }
}

function savePreference(key: string, enabled: boolean) {
  try {
    localStorage.setItem(key, enabled ? '1' : '0');
  } catch {
    // The current tab can still use the preference without persistent storage.
  }
}

export function useUpdateNotice(token: string) {
  const [automatic, setAutomatic] = useState(() => preference(autoKey, true));
  const [preview, setPreview] = useState(() => preference(previewKey, false));
  const [report, setReport] = useState<UpdateReport>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const active = useRef<AbortController | undefined>(undefined);

  const selectPreview = useCallback((enabled: boolean) => {
    // A result for the other channel must not appear as the selected channel's result.
    setReport((previous) => previous && { ...previous, update: 'unknown' });
    setPreview(enabled);
  }, []);

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === null || event.key === autoKey) setAutomatic(preference(autoKey, true));
      if (event.key === null || event.key === previewKey) {
        const enabled = preference(previewKey, false);
        if (enabled !== preview) selectPreview(enabled);
      }
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [preview, selectPreview]);

  const check = useCallback(
    (manual = false) => {
      if (active.current) return;
      const controller = new AbortController();
      active.current = controller;
      const mode = manual ? 'manual' : automatic && preference(autoKey, true) ? 'auto' : 'local';
      const query = new URLSearchParams({ mode, preview: preview ? '1' : '0' });
      setBusy(true);
      setFailed(false);
      void (async () => {
        try {
          const response = await fetch(endpoint + '?' + query, {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token },
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
          });
          if (!response.ok) throw new Error('Update status is unavailable.');
          const result = (await response.json()) as UpdateReport;
          if (!controller.signal.aborted) setReport(result);
        } catch {
          if (!controller.signal.aborted) setFailed(true);
        } finally {
          if (active.current === controller) {
            active.current = undefined;
            setBusy(false);
          }
        }
      })();
    },
    [automatic, preview, token],
  );

  useEffect(() => {
    check();
    return () => {
      active.current?.abort();
      active.current = undefined;
    };
  }, [check]);

  return {
    automatic,
    preview,
    report,
    busy,
    failed,
    check,
    setAutomatic: (enabled: boolean) => {
      savePreference(autoKey, enabled);
      setAutomatic(enabled);
    },
    setPreview: (enabled: boolean) => {
      savePreference(previewKey, enabled);
      selectPreview(enabled);
    },
  };
}

type Notice = ReturnType<typeof useUpdateNotice>;

export function updateNotification(notice: Notice, language: keyof typeof labels) {
  if (notice.failed || !notice.report) return '';
  if (notice.report.restart === 'pending') return labels[language].restart.pending;
  const channel = notice.preview ? notice.report.next : notice.report.latest;
  if (notice.report.update === 'available' && channel?.value && !channel.previous)
    return labels[language].update.available;
  return '';
}

function CheckedValue({
  result,
  children,
  failed,
}: {
  result?: CheckResult<unknown>;
  children: React.ReactNode;
  failed: boolean;
}) {
  const language = useLanguage();
  const t = labels[language];
  const timestamp = result?.checkedAt ?? result?.attemptedAt;
  const date = timestamp === undefined ? undefined : new Date(timestamp);
  return (
    <>
      {children}
      {date && (
        <small>
          {failed || result?.previous ? t.previous : t.checked}{' '}
          <time dateTime={date.toISOString()}>{date.toLocaleString(language)}</time>
        </small>
      )}
    </>
  );
}

export function UpdateNotice({ notice }: { notice: Notice }) {
  const language = useLanguage();
  const t = labels[language];
  const { automatic, preview, report, busy, failed, check } = notice;
  return (
    <details className="update-notice">
      <summary>{updateNotification(notice, language) || t.title}</summary>
      <div className="update-notice-controls">
        <label>
          <input
            type="checkbox"
            checked={automatic}
            onChange={(e) => notice.setAutomatic(e.target.checked)}
          />
          {t.auto}
        </label>
        <label>
          <input
            type="checkbox"
            checked={preview}
            onChange={(e) => notice.setPreview(e.target.checked)}
          />
          {t.preview}
        </label>
        <button type="button" disabled={busy} onClick={() => check(true)}>
          {t.check}
        </button>
      </div>
      <dl className="update-notice-versions">
        <dt>{t.running}</dt>
        <dd>
          {report?.running ? (
            <>
              v{report.running.version}{' '}
              {report.running.sha ? <code>{report.running.sha}</code> : t.unavailable}
              {!report.running.clean && <small>{t.local}</small>}
            </>
          ) : (
            t.unavailable
          )}
        </dd>
        <dt>{t.installed}</dt>
        <dd>
          {report?.installed ? 'v' + report.installed.version : t.unavailable}
          {report?.installed?.local && <small>{t.local}</small>}
          {report && <small>{t.restart[report.restart]}</small>}
        </dd>
        <dt>npm latest</dt>
        <dd>
          <CheckedValue result={report?.latest} failed={failed}>
            {report?.latest.value ? 'v' + report.latest.value.version : t.unavailable}
            {!preview && report && <small>{t.update[report.update]}</small>}
          </CheckedValue>
        </dd>
        {preview && (
          <>
            <dt>npm next</dt>
            <dd>
              <CheckedValue result={report?.next} failed={failed}>
                {report?.next?.value
                  ? 'v' + report.next.value.version
                  : report?.next?.value === null
                    ? t.missing
                    : t.unavailable}
                {report && <small>{t.update[report.update]}</small>}
              </CheckedValue>
            </dd>
          </>
        )}
        <dt>GitHub main</dt>
        <dd>
          <CheckedValue result={report?.main} failed={failed}>
            {report?.main.value ? (
              <>
                <code>{report.main.value.sha}</code>
                <small>{t.main[report.main.value.relation]}</small>
              </>
            ) : (
              t.unavailable
            )}
          </CheckedValue>
        </dd>
      </dl>
      <div role="status">{busy ? t.checking : failed ? t.failure : ''}</div>
    </details>
  );
}
