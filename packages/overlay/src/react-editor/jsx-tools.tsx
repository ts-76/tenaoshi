import { useState, useRef } from 'react';
import type { EditorSession } from './session.js';
import type { EditorConfig } from '../editor-html.js';
import type { SourcePreviewFile } from '@tenaoshi/core';
import { SourceDiff } from './staged-controls.js';
export function JsxTools({ editor, config }: { editor: EditorSession; config: EditorConfig }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, rename] = useState('');
  const [items, list] = useState<
    { line: number; column: number; parent: string; source: string }[]
  >([]);
  const [preview, review] = useState<{
    selection?: string;
    body: string;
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
  async function run(mode: string, slot?: number, apply = false) {
    wait(true);
    fail('');
    try {
      const body = JSON.stringify({
        action: 'jsx',
        ...ref(),
        mode,
        slot,
        name: mode === 'extract' ? name : undefined,
        apply: false,
      });
      if (apply && body !== preview?.body) throw Error('Selection changed. Preview again.');
      if (apply && preview?.selection) editor.jsxSelection(preview.selection);
      const response = await fetch(config.annotationsUrl!, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...JSON.parse(body), apply }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error);
      if (apply) dialog.current?.close();
      else {
        setFile(data.file);
        list(data.items);
        review(data.files ? { body, files: data.files, selection: data.selection } : undefined);
      }
    } catch (e) {
      if (apply) editor.jsxSelection();
      fail(String(e));
      review(undefined);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <button
        onClick={() => {
          list([]);
          review(undefined);
          dialog.current?.showModal();
          void run('list');
        }}
      >
        JSX
      </button>
      <dialog
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
        ref={dialog}
        className="staged-dialog"
        aria-label="JSX tools"
      >
        <div className="staged-dialog-body">
          <header>
            <h2>JSX · current file</h2>
            <button disabled={busy} onClick={() => dialog.current?.close()}>
              Close
            </button>
          </header>
          <div className="staged-review">
            <fieldset disabled={busy}>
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
                <p key={i}>
                  <strong>
                    {file}:{item.line}:{item.column} · &lt;{item.parent}&gt;
                  </strong>{' '}
                  <code>{item.source}</code>{' '}
                  <button onClick={() => void run('restore', i)}>Restore</button>
                  <button onClick={() => void run('move', i)}>Move into selection</button>
                </p>
              ))}
              {error && <p role="alert">{error}</p>}
              {preview && (
                <>
                  <SourceDiff files={preview.files} />
                  <button
                    onClick={() => {
                      const { mode, slot } = JSON.parse(preview.body);
                      void run(mode, slot, true);
                    }}
                  >
                    Apply changes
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
