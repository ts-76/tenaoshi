import { useMessages, detailError } from './language.js';
import { createPortal } from 'react-dom';
import { canContainImage } from '@tenaoshi/core';
import { useEffect, useRef, useState } from 'react';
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
  const t = useMessages();

  const launch = useRef<HTMLDivElement>(null);
  const [host, setHost] = useState<Element | null>(null);
  useEffect(() => setHost(launch.current?.closest('.workbench') ?? document.body), []);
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
  const [local, setLocal] = useState<{ file: File; url: string }>();
  useEffect(
    () => () => {
      if (local) URL.revokeObjectURL(local.url);
    },
    [local],
  );
  useEffect(() =>
    editor.onImageDrop((file) => {
      if (!pending && !dialog.current?.open && !snapshot.interacting) void open(file);
    }),
  );
  function choose(file: File | null) {
    setSrc('');
    setLocal(undefined);
    setError('');
    if (
      !file ||
      !/\.(png|jpe?g|webp|gif|avif)$/i.test(file.name) ||
      !file.size ||
      file.size > 5 * 1024 * 1024
    ) {
      setError('Choose one PNG, JPEG, WebP, GIF or AVIF image up to 5 MiB.');
      return;
    }
    setLocal({ file, url: URL.createObjectURL(file) });
  }
  async function open(file?: File | null) {
    setTarget(snapshot.selection ?? undefined);
    setFailed([]);
    setScan(undefined);
    setSrc('');
    setAlt('');
    setDecorative(false);
    setError('');
    setLocal(undefined);
    dialog.current?.showModal();
    if (file !== undefined) {
      choose(file);
      return;
    }
    setPending(true);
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
    if (!target || pending || !ready) return;
    setPending(true);
    setError('');
    try {
      const preview = new Image();
      preview.referrerPolicy = 'no-referrer';
      preview.src = local?.url ?? new URL(src.slice(1), editor.previewUrl).href;
      await preview.decode();
      let url = src;
      if (local) {
        const response = await fetch(config.annotationsUrl!, {
          method: 'PUT',
          headers: {
            Authorization: 'Bearer ' + config.token,
            'X-Tenaoshi-Image': encodeURIComponent(local.file.name),
            'Content-Type': 'application/octet-stream',
          },
          body: local.file,
        });
        const result = await response.json();
        if (!response.ok || typeof result.src !== 'string')
          throw Error(result.error || 'Could not import image.');
        url = result.src;
      }
      await editor.writeImage(target, url, replace ? undefined : decorative ? '' : alt.trim());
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
    !snapshot.selectionLocked &&
    !snapshot.insertTool &&
    canInsert(snapshot) &&
    snapshot.sourceReady &&
    snapshot.selectedIds.length === 1 &&
    target?.sharedInstances === 1 &&
    target.instanceId === snapshot.selection?.instanceId;
  return (
    <>
      <div className="image-launch" ref={launch}>
        <Button
          size="sm"
          variant="secondary"
          label={t('Image assets')}
          onClick={() => void open()}
          isDisabled={pending}
        />
      </div>
      {host &&
        createPortal(
          <dialog
            className="staged-dialog"
            aria-label={t('Image assets')}
            ref={dialog}
            onClose={() => setLocal(undefined)}
            onDragOver={(event) => {
              if (event.dataTransfer.types.includes('Files')) event.preventDefault();
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (!pending)
                choose(event.dataTransfer.files.length === 1 ? event.dataTransfer.files[0] : null);
            }}
            onCancel={(e) => {
              if (pending) e.preventDefault();
            }}
          >
            <div className="staged-dialog-body">
              <header>
                <h2>{t('Image assets')}</h2>
                <Button
                  size="sm"
                  variant="ghost"
                  label={t('Close')}
                  onClick={() => dialog.current?.close()}
                  isDisabled={pending}
                />
              </header>
              <div className="staged-review" aria-busy={pending}>
                {pending && <p role="status">{t('Working…')}</p>}
                <div className="image-upload">
                  <label>
                    {t('Choose or drop an image · up to 5 MiB')}
                    <input
                      type="file"
                      accept=".png,.jpg,.jpeg,.gif,.webp,.avif"
                      disabled={pending}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) choose(file);
                        event.target.value = '';
                      }}
                    />
                  </label>
                  {local && (
                    <>
                      <img
                        src={local.url}
                        alt={t('Local preview')}
                        onError={() => {
                          setError('Cannot decode this image. Choose another file.');
                          setLocal(undefined);
                        }}
                      />
                      <p>{t('Save to {0}', 'public/assets/' + local.file.name)}</p>
                      <p>
                        {t(
                          replace ? 'Replace selected {0}' : 'Insert into selected {0}',
                          target?.tag ?? '',
                        )}{' '}
                        · {target?.source}
                      </p>
                      <p>{t('Undo restores the JSX and keeps the imported file.')}</p>
                    </>
                  )}
                </div>
                {scan?.limited && (
                  <p>{t('Only part of public/ is shown. The scan reached its limit.')}</p>
                )}
                <div className="image-grid">
                  {scan?.images.map((url) => (
                    <button
                      key={url}
                      type="button"
                      disabled={pending || failed.includes(url)}
                      aria-pressed={src === url}
                      onClick={() => {
                        setLocal(undefined);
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
                      {failed.includes(url) && t(' (unavailable)')}
                    </button>
                  ))}
                </div>
              </div>
              <footer>
                <div className="image-description">
                  {target && !supported ? (
                    <span>
                      {replace
                        ? t('Edit picture or srcSet sources in code.')
                        : t('Choose an HTML container that accepts images.')}
                    </span>
                  ) : !ready ? (
                    <span>{t('Select a single editable JSX container or image first.')}</span>
                  ) : replace ? (
                    <span>{t('Keep the current alternative text and other attributes.')}</span>
                  ) : (
                    <>
                      <label>
                        {t('Alternative text')}{' '}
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
                        {t('Decorative image')}{' '}
                      </label>
                    </>
                  )}
                  {error && <span role="alert">{detailError(error)}</span>}
                </div>
                <Button
                  size="sm"
                  label={replace ? t('Replace image') : t('Insert image')}
                  isDisabled={
                    !ready ||
                    pending ||
                    (!src && !local) ||
                    failed.includes(src) ||
                    (!replace && !decorative && !alt.trim())
                  }
                  onClick={save}
                />
              </footer>
            </div>
          </dialog>,
          host,
        )}
    </>
  );
}
