import { canContainImage } from '@tenaoshi/core';
import { useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import type { EditorConfig } from '../editor-html.js';
import { canInsert, type EditorSnapshot, type Selection } from './editor-model.js';
import type { EditorSession } from './session.js';
import './image-assets.css';

export function ImageAssets({
  config,
  editor,
  snapshot,
}: {
  config: EditorConfig;
  editor: EditorSession;
  snapshot: EditorSnapshot;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<Selection>();
  const [scan, setScan] = useState<{ images: string[]; limited: boolean }>();
  const [failed, setFailed] = useState<string[]>([]);
  const [src, setSrc] = useState('');
  const [alt, setAlt] = useState('');
  const [decorative, setDecorative] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const replace = target?.tag === 'img';
  async function open() {
    setTarget(snapshot.selection ?? undefined);
    setFailed([]);
    setScan(undefined);
    setSrc('');
    setAlt('');
    setDecorative(false);
    setError('');
    setPending(true);
    dialog.current?.showModal();
    try {
      const response = await fetch(config.annotationsUrl!, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'scan-images' }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load images.');
      setScan(result);
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(false);
    }
  }
  async function save() {
    if (!target || pending) return;
    setPending(true);
    setError('');
    try {
      const preview = new Image();
      preview.referrerPolicy = 'no-referrer';
      preview.src = new URL(src.slice(1), editor.previewUrl).href;
      await preview.decode();
      await editor.writeImage(target, src, replace ? undefined : decorative ? '' : alt.trim());
      dialog.current?.close();
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(false);
    }
  }
  const supported =
    target && (replace ? snapshot.selection?.plainImage : canContainImage(target.tag));
  const ready =
    supported &&
    canInsert(snapshot) &&
    snapshot.sourceReady &&
    snapshot.selectedIds.length === 1 &&
    target?.sharedInstances === 1 &&
    target.instanceId === snapshot.selection?.instanceId;
  return (
    <>
      <div className="image-launch">
        <Button
          size="sm"
          variant="secondary"
          label="Image assets"
          onClick={open}
          isDisabled={pending}
        />
      </div>
      <dialog
        className="staged-dialog"
        aria-label="Image assets"
        ref={dialog}
        onCancel={(e) => {
          if (pending) e.preventDefault();
        }}
      >
        <div className="staged-dialog-body">
          <header>
            <h2>Image assets</h2>
            <Button
              size="sm"
              variant="ghost"
              label="Close"
              onClick={() => dialog.current?.close()}
              isDisabled={pending}
            />
          </header>
          <div className="staged-review" aria-busy={pending}>
            {pending && <p role="status">Working…</p>}
            {scan && !scan.images.length && (
              <p>Add PNG, JPEG, WebP, GIF or AVIF files to public/ and reopen this panel.</p>
            )}
            {scan?.limited && <p>Only part of public/ is shown. The scan reached its limit.</p>}
            <div className="image-grid">
              {scan?.images.map((url) => (
                <button
                  key={url}
                  type="button"
                  disabled={failed.includes(url)}
                  aria-pressed={src === url}
                  onClick={() => {
                    setSrc(url);
                    setError('');
                  }}
                >
                  <img
                    alt=""
                    loading="lazy"
                    onError={() => setFailed((current) => [...current, url])}
                    referrerPolicy="no-referrer"
                    src={new URL(url.slice(1), editor.previewUrl).href}
                  />
                  {decodeURIComponent(url.slice(1))}
                  {failed.includes(url) && ' (unavailable)'}
                </button>
              ))}
            </div>
          </div>
          <footer>
            <div className="image-description">
              {target && !supported ? (
                <span>
                  {replace
                    ? 'Edit picture or srcSet sources in code.'
                    : 'Choose an HTML container that accepts images.'}
                </span>
              ) : !ready ? (
                <span>Select a single editable JSX container or image first.</span>
              ) : replace ? (
                <span>Keep the current alternative text and other attributes.</span>
              ) : (
                <>
                  <label>
                    Alternative text{' '}
                    <input
                      maxLength={1000}
                      disabled={decorative}
                      value={alt}
                      onChange={(e) => setAlt(e.target.value)}
                    />
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={decorative}
                      onChange={(e) => setDecorative(e.target.checked)}
                    />{' '}
                    Decorative image
                  </label>
                </>
              )}
              {error && <span role="alert">{error}</span>}
            </div>
            <Button
              size="sm"
              label={replace ? 'Replace image' : 'Insert image'}
              isDisabled={
                !ready ||
                pending ||
                !src ||
                failed.includes(src) ||
                (!replace && !decorative && !alt.trim())
              }
              onClick={save}
            />
          </footer>
        </div>
      </dialog>
    </>
  );
}
