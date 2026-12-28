import { textRows } from './review-rows.js';
import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { Megaphone } from 'lucide-react';
import { useLanguage } from './language.js';
import { MenuItem } from './toolbar-menu.js';
import data from './release-notes.json' with { type: 'json' };
import { MigrationGuide } from './migration-guide.js';
import { releases, sections, type ReleaseNote } from './migration-notes.js';
import './whats-new.css';
import { UpdateNotice, updateNotification, useUpdateNotice } from './update-notice.js';

declare const __TENAOSHI_VERSION__: string;
const currentVersion = __TENAOSHI_VERSION__;
const { headings } = data;
const current = releases.find((release) => release.version === currentVersion);
const versions = current
  ? [current, ...releases.filter((release) => release !== current)]
  : releases;
const storagePrefix = 'tenaoshi.whats-new.read.';

const labels = {
  en: {
    title: "What's New",
    history: 'Release history',
    migration: 'Upgrade guide',
    version: 'Release',
    current: 'Running',
    unread: 'Unread',
    missing: 'Release notes for v{version} are unavailable.',
    annotations: 'Open Annotations',
    close: 'Close',
    help: 'Help',
  },
  ja: {
    title: 'リリース履歴',
    history: '版ごとの変更',
    migration: '移行ガイド',
    version: 'リリース',
    current: '実行中',
    unread: '未読',
    missing: 'v{version} のリリースノートは同梱されていません。',
    annotations: '注釈を開く',
    close: '閉じる',
    help: 'ヘルプ',
  },
};

function readVersions() {
  try {
    return new Set(
      versions
        .filter(({ version }) => localStorage.getItem(storagePrefix + version) === '1')
        .map(({ version }) => version),
    );
  } catch {
    return new Set<string>();
  }
}

function NoteText({ text }: { text: string }) {
  return textRows(text.split(/(`[^`]+`)/)).map(({ text: part, key }) => (
    <Fragment key={key}>
      {part.startsWith('`') && part.endsWith('`') && part.length > 2 ? (
        <code>{part.slice(1, -1)}</code>
      ) : (
        part
      )}
    </Fragment>
  ));
}

export function WhatsNew({
  token,
  openAnnotations,
  openHelp,
}: {
  token: string;
  openAnnotations?: () => void;
  openHelp: () => void;
}) {
  const language = useLanguage();
  const t = labels[language];
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const notes = useRef<HTMLDivElement>(null);
  const [read, setRead] = useState(readVersions);
  const [selected, setSelected] = useState(versions[0]?.version ?? '');
  const [view, setView] = useState<'history' | 'migration'>('history');
  const release = versions.find(({ version }) => version === selected);
  const unread = versions.filter(({ version }) => !read.has(version)).length;
  const updates = useUpdateNotice(token);
  const notification = updateNotification(updates, language);

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === null || event.key.startsWith(storagePrefix)) setRead(readVersions());
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  function markRead(version: string) {
    if (!version || read.has(version)) return;
    setRead((previous) => new Set(previous).add(version));
    try {
      localStorage.setItem(storagePrefix + version, '1');
    } catch {
      // Keep the read state for this session if storage is unavailable.
    }
  }

  function renderNote(note: ReleaseNote) {
    return (
      <>
        <NoteText text={note[language]} />
        {note.prs.length > 0 && (
          <span className="whats-new-prs"> {note.prs.map((pr) => `#${pr}`).join(', ')}</span>
        )}
        {note.feature === 'annotations' && openAnnotations && (
          <button
            type="button"
            className="whats-new-action"
            onClick={() => {
              dialog.current?.close();
              openAnnotations();
            }}
          >
            {t.annotations}
          </button>
        )}
      </>
    );
  }

  return (
    <>
      <MenuItem
        icon={Megaphone}
        label={t.title}
        detail={unread > 0 && <span aria-hidden="true">{unread}</span>}
        className="whats-new-trigger"
        data-unread={unread > 0 || undefined}
        aria-haspopup="dialog"
        aria-label={[t.title, unread ? `${t.unread} ${unread}` : '', notification]
          .filter(Boolean)
          .join(' · ')}
        data-update={notification || undefined}
        title={notification || undefined}
        onClick={() => {
          dialog.current?.showModal();
          close.current?.focus();
          if (view === 'history') markRead(selected);
          updates.check();
        }}
      />
      <dialog
        ref={dialog}
        className="staged-dialog whats-new"
        aria-labelledby={titleId}
        aria-modal="true"
      >
        <div className="whats-new-layout">
          <header>
            <h2 id={titleId}>{t.title}</h2>
            <div className="whats-new-actions">
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => {
                  dialog.current?.close();
                  openHelp();
                }}
              >
                {t.help}
              </button>
              <button ref={close} type="button" onClick={() => dialog.current?.close()}>
                {t.close}
              </button>
            </div>
          </header>
          <div className="whats-new-notes" ref={notes}>
            <UpdateNotice notice={updates} />
            <div className="whats-new-views">
              <button
                type="button"
                aria-pressed={view === 'history'}
                onClick={() => {
                  setView('history');
                  markRead(selected);
                }}
              >
                {t.history}
              </button>
              <button
                type="button"
                aria-pressed={view === 'migration'}
                onClick={() => setView('migration')}
              >
                {t.migration}
              </button>
            </div>
            {view === 'migration' && (
              <MigrationGuide
                runningVersion={currentVersion}
                report={updates.report}
                preview={updates.preview}
                failed={updates.failed}
                renderNote={renderNote}
              />
            )}
            {view === 'history' && !current && (
              <p>{t.missing.replace('{version}', currentVersion)}</p>
            )}
            {view === 'history' && release && (
              <>
                <div className="whats-new-version">
                  <label>
                    {t.version}
                    <select
                      value={selected}
                      onChange={(event) => {
                        setSelected(event.target.value);
                        markRead(event.target.value);
                        if (notes.current) notes.current.scrollTop = 0;
                      }}
                    >
                      {versions.map(({ version }) => (
                        <option key={version} value={version}>
                          v{version}
                          {version === currentVersion ? ` · ${t.current}` : ''}
                          {!read.has(version) ? ` · ${t.unread}` : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                  <time dateTime={release.date}>{release.date}</time>
                </div>
                {sections.map((section) => {
                  const entries = release.notes[section] ?? [];
                  if (!entries.length) return null;
                  return (
                    <section key={section}>
                      <h3>{headings[section][language]}</h3>
                      <ul>
                        {entries.map((note) => (
                          <li key={note.en}>{renderNote(note)}</li>
                        ))}
                      </ul>
                    </section>
                  );
                })}
              </>
            )}
          </div>
        </div>
      </dialog>
    </>
  );
}
