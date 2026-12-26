import { confirmAction } from './confirm-dialog.js';
import { useMessages, detailError } from './language.js';
import { useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { GitBranch } from 'lucide-react';
import type { EditorConfig } from '../editor-html.js';
import type { EditorSnapshot } from './editor-model.js';
import './git-review.css';

type Status = {
  branch: string;
  head: string;
  revision: string;
  files: { path: string; status: string }[];
  managed?: { base: string; start: string; pushed?: string; url?: string };
};
export function GitReview({
  config,
  snapshot,
}: {
  config: EditorConfig;
  snapshot: EditorSnapshot;
}) {
  const t = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<Status>();
  const [paths, select] = useState<string[]>([]);
  const [preview, show] = useState<{ diff: string; review: string }>();
  const [branch, setBranch] = useState('');
  const [message, setMessage] = useState('');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const locked =
    busy ||
    snapshot.connection !== 'ready' ||
    snapshot.saving ||
    snapshot.hasDraft ||
    Boolean(snapshot.firstEditActive);
  async function request(operation: string, text?: string) {
    if (locked) return;
    setBusy(true);
    setError('');
    if (operation === 'status') setState(undefined);
    try {
      const response = await fetch(config.annotationsUrl!, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'git',
          operation,
          revision: state?.revision,
          text,
          paths: operation === 'preview' || operation === 'commit' ? paths : undefined,
          review: preview?.review,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || 'Refresh Git status and retry.');
      if (operation === 'preview') {
        show(data);
        return;
      }
      setState(data);
      select([]);
      show(undefined);
      setBranch('');
      setMessage('');
      setTitle('');
    } catch (e) {
      show(undefined);
      setError(e instanceof Error ? e.message : 'Refresh and retry.');
    } finally {
      setBusy(false);
    }
  }
  const flow = state?.managed;
  return (
    <>
      <IconButton
        label={t('Git changes')}
        tooltip={t('Git changes')}
        size="sm"
        variant="ghost"
        icon={<Icon icon={GitBranch} size="sm" />}
        isDisabled={locked}
        onClick={() => {
          dialog.current?.showModal();
          void request('status');
        }}
      />
      <dialog
        ref={dialog}
        className="staged-dialog git-review"
        aria-label={t('Git changes')}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <div className="staged-dialog-body">
          <header>
            <div>
              <h2>{t('Git changes')}</h2>
              {state && (
                <p>
                  {state.branch} · {state.head.slice(0, 8)}
                </p>
              )}
            </div>
            <Button
              size="sm"
              label={t('Refresh')}
              isDisabled={locked}
              onClick={() => void request('status')}
            />
          </header>
          <div className="git-scroll">
            {state && (
              <>
                <div className="git-row">
                  <input
                    aria-label={t('New branch name')}
                    placeholder={t('New branch from current HEAD')}
                    disabled={locked}
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                  />
                  <Button
                    size="sm"
                    label={t('Create branch')}
                    isDisabled={locked || !branch.trim()}
                    onClick={() => void request('branch', branch)}
                  />
                </div>
                <p>
                  {t(
                    'Commit whole files on {0}. Staged files stay in Git and cannot be selected.',
                    state.branch,
                  )}
                </p>
                {state.files.length === 0 && <p>{t('Working tree clean')}</p>}
                {state.files.map(({ path, status }) => (
                  <label key={path}>
                    <input
                      type="checkbox"
                      disabled={locked || ![' ', '?'].includes(status[0])}
                      checked={paths.includes(path)}
                      onChange={(e) => {
                        select(
                          e.target.checked ? [...paths, path] : paths.filter((p) => p !== path),
                        );
                        show(undefined);
                      }}
                    />
                    <code>{status}</code>
                    <span>{path}</span>
                  </label>
                ))}
                <Button
                  size="sm"
                  label={t('Review diff ({0})', paths.length)}
                  isDisabled={locked || !paths.length}
                  onClick={() => void request('preview')}
                />
                {preview && (
                  <>
                    <pre tabIndex={0}>{preview.diff}</pre>
                    <div className="git-row">
                      <input
                        aria-label={t('Commit message')}
                        placeholder={t('Commit message')}
                        disabled={locked}
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                      />
                      <Button
                        size="sm"
                        label={t('Commit selected')}
                        isDisabled={locked || !message.trim()}
                        onClick={() => void request('commit', message)}
                      />
                    </div>
                  </>
                )}
                {!flow ? (
                  <p>{t('To push and open a PR, create a new branch here before committing.')}</p>
                ) : (
                  <>
                    <div className="git-row">
                      <span>
                        origin/{state.branch} → {flow.base}
                      </span>
                      <Button
                        size="sm"
                        label={t('Push branch')}
                        isDisabled={
                          locked || state.head === flow.start || flow.pushed === state.head
                        }
                        onClick={async () => {
                          const question = t(
                            'Push commits {0}…{1} to origin/{2}?',
                            flow.start.slice(0, 8),
                            state.head.slice(0, 8),
                            state.branch,
                          );
                          // The request carries this render's revision; the server rejects a newer one.
                          if (await confirmAction({ question, action: t('Push branch') }))
                            await request('push');
                        }}
                      />
                    </div>
                    {flow.url ? (
                      <a href={flow.url} target="_blank" rel="noreferrer">
                        {t('View pull request')}
                      </a>
                    ) : (
                      <div className="git-row">
                        <input
                          aria-label={t('Pull request title')}
                          placeholder={t('Pull request title')}
                          disabled={locked}
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                        />
                        <Button
                          size="sm"
                          label={t('Create PR')}
                          isDisabled={locked || flow.pushed !== state.head || !title.trim()}
                          onClick={async () => {
                            const question = t(
                              'Open a GitHub PR from {0} into {1}?',
                              state.branch,
                              flow.base,
                            );
                            if (await confirmAction({ question, action: t('Create PR') }))
                              await request('pr', title);
                          }}
                        />
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>
          <footer>
            <div aria-live="polite">
              {busy ? t('Working…') : error && <p className="staged-error">{detailError(error)}</p>}
            </div>
            <Button
              size="sm"
              label={t('Close')}
              isDisabled={busy}
              onClick={() => dialog.current?.close()}
            />
          </footer>
        </div>
      </dialog>
    </>
  );
}
