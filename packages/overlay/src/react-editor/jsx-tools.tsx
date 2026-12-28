import { useState, useRef } from 'react';
import { Braces } from 'lucide-react';
import type { EditorSession } from './session.js';
import type { EditorConfig } from '../editor-html.js';
import type { SourcePreviewFile } from '@tenaoshi/core';
import { SourceDiff } from './staged-controls.js';
import { useMessages } from './language.js';
import { MenuItem } from './toolbar-menu.js';

type Component = { name: string; file: string; digest: string; reason?: string };
type Library = { components: Component[]; limited: boolean; skipped: number };

export function JsxTools({ editor, config }: { editor: EditorSession; config: EditorConfig }) {
  const t = useMessages();
  const [library, setLibrary] = useState<Library>();
  const [query, search] = useState('');
  const matches = library?.components.filter((item) =>
    (item.name + ' ' + item.file).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, rename] = useState('');
  const [items, list] = useState<
    { line: number; column: number; parent: string; source: string }[]
  >([]);
  const [preview, review] = useState<{
    selection?: string;
    destination?: string;
    jsx?: string;
    body: string;
    mode: string;
    slot?: number;
    component?: Component;
    files: SourcePreviewFile[];
  }>();
  const [file, setFile] = useState('');
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  function ref() {
    const state = editor.getSnapshot();
    if (
      !state.previewReady ||
      state.connection !== 'ready' ||
      state.interacting ||
      state.saving ||
      state.hasDraft ||
      state.stagedMode ||
      state.selectedIds.length !== 1 ||
      !state.selection ||
      state.selection.sharedInstances !== 1
    )
      throw Error('Select one unshared JSX element in Instant mode.');
    const { file, line, column, expectedDigest } = editor.jsxTarget(state.selection);
    return { file, line, column, expectedDigest };
  }
  async function run(mode: string, slot?: number, apply = false, component?: Component) {
    wait(true);
    fail('');
    try {
      const payload = {
        action: mode === 'component' ? 'component' : 'jsx',
        component: component && {
          name: component.name,
          file: component.file,
          digest: component.digest,
        },
        ...ref(),
        mode: mode === 'component' ? undefined : mode,
        slot,
        name: mode === 'extract' ? name : undefined,
        apply: false,
      };
      const body = JSON.stringify(payload);
      if (apply && body !== preview?.body) throw Error('Selection changed. Preview again.');
      if (apply && preview?.selection) editor.jsxSelection(preview.selection);
      const response = await fetch(config.annotationsUrl!, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, apply }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error);
      if (apply) dialog.current?.close();
      else {
        if (data.components) setLibrary(data);
        if (data.items) {
          setFile(data.file);
          list(data.items);
        }
        review(
          data.files
            ? {
                body,
                mode,
                slot,
                component,
                files: data.files,
                selection: data.selection,
                destination: data.destination,
                jsx: data.jsx,
              }
            : undefined,
        );
      }
    } catch (e) {
      if (apply) editor.jsxSelection();
      fail(e instanceof Error ? e.message : String(e));
      review(undefined);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <MenuItem
        icon={Braces}
        label={t('JSX tools')}
        aria-haspopup="dialog"
        onClick={() => {
          list([]);
          setLibrary(undefined);
          search('');
          review(undefined);
          dialog.current?.showModal();
          void run('list');
        }}
      />
      <dialog
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
        ref={dialog}
        className="staged-dialog"
        aria-label={t('JSX tools')}
      >
        <div className="staged-dialog-body">
          <header>
            <h2>{library ? t('Insert component') : 'JSX · ' + (file || 'current file')}</h2>
            <button disabled={busy} onClick={() => dialog.current?.close()}>
              {t('Close')}
            </button>
          </header>
          <div className="staged-review">
            <fieldset disabled={busy}>
              {library ? (
                <div className="component-library">
                  <div>
                    <button
                      onClick={() => {
                        if (preview) review(undefined);
                        else setLibrary(undefined);
                        fail('');
                      }}
                    >
                      {t('Back')}
                    </button>
                    {!preview && (
                      <button onClick={() => void run('component')}>
                        {t('Refresh components')}
                      </button>
                    )}
                  </div>
                  {!preview && (
                    <>
                      <label>
                        {t('Search by component or file')}
                        <input
                          type="search"
                          value={query}
                          onChange={(event) => {
                            search(event.target.value);
                            fail('');
                          }}
                        />
                      </label>
                      {(library.limited || library.skipped > 0) && (
                        <p>{t('Some files were skipped. Results may be incomplete.')}</p>
                      )}
                      {!matches?.length && <p>{t('No matching components.')}</p>}
                      <ul>
                        {matches?.map((item) => (
                          <li key={item.file + ':' + item.name}>
                            <div>
                              <strong>{item.name}</strong>
                              <code>{item.file}</code>
                              {item.reason && <p>{t(item.reason)}</p>}
                            </div>
                            <button
                              disabled={!!item.reason}
                              aria-label={t('Preview {0} from {1}', item.name, item.file)}
                              onClick={() => void run('component', undefined, false, item)}
                            >
                              {t('Preview insertion')}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  {preview && (
                    <p>{t('Append {0} inside {1}', preview.jsx!, preview.destination!)}</p>
                  )}
                </div>
              ) : (
                <>
                  <button onClick={() => void run('component')}>{t('Insert component')}</button>
                  <label>
                    Component name{' '}
                    <input
                      value={name}
                      onChange={(e) => {
                        rename(e.target.value);
                        review(undefined);
                      }}
                      placeholder="CardTitle"
                    />
                  </label>
                  <button onClick={() => void run('extract')}>Preview extraction</button>
                  <button onClick={() => void run('park')}>Park static element</button>
                  {items.map((item, i) => (
                    <p key={JSON.stringify([file, item.line, item.column])}>
                      <strong>
                        {file}:{item.line}:{item.column} · &lt;{item.parent}&gt;
                      </strong>{' '}
                      <code>{item.source}</code>{' '}
                      <button onClick={() => void run('restore', i)}>Restore</button>
                      <button onClick={() => void run('move', i)}>Move into selection</button>
                    </p>
                  ))}
                </>
              )}
              {error && (
                <p className="staged-error" role="alert">
                  {t(error)}
                </p>
              )}
              {preview && (
                <>
                  <SourceDiff files={preview.files} />
                  <button
                    onClick={() => {
                      void run(preview.mode, preview.slot, true, preview.component);
                    }}
                  >
                    {t('Apply changes')}
                  </button>
                </>
              )}
            </fieldset>
          </div>
        </div>
      </dialog>
    </>
  );
}
