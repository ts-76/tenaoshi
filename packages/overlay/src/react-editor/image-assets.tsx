import { useMessages, detailError } from './language.js';
import { createPortal } from 'react-dom';
import { canContainImage, clipboardMarkup } from '@tenaoshi/core';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import type { EditorConfig } from '../editor-html.js';
import { canInsert, type EditorSnapshot, type Selection } from './editor-model.js';
import type { EditorSession } from './session.js';
import { imagePath } from './image-path.js';
import './image-assets.css';

type LocalImage = { file: File; url: string };

function imageFileError(file: File | null, clipboard: boolean) {
  if (clipboard && file && file.size > 512 * 1024) {
    return 'Clipboard images must be at most 512 KiB. Use file upload for images up to 5 MiB.';
  }
  if (
    !file ||
    !/\.(png|jpe?g|webp|gif|avif)$/i.test(file.name) ||
    !file.size ||
    file.size > 5 * 1024 * 1024
  ) {
    return 'Choose one PNG, JPEG, WebP, GIF or AVIF image up to 5 MiB.';
  }
  return '';
}

async function prepareImage(
  config: EditorConfig,
  previewUrl: string,
  src: string,
  local?: LocalImage,
): Promise<string> {
  const preview = new Image();
  preview.referrerPolicy = 'no-referrer';
  preview.src = local?.url ?? new URL(src.slice(1), previewUrl).href;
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
  return url;
}

type ImageScan = { images: ReturnType<typeof imagePath>[]; limited: boolean };

function ImageGallery({
  scan,
  query,
  setQuery,
  pending,
  failed,
  src,
  previewUrl,
  onChoose,
  onFailure,
}: {
  scan?: ImageScan;
  query: string;
  setQuery(query: string): void;
  pending: boolean;
  failed: ReadonlySet<string>;
  src: string;
  previewUrl: string;
  onChoose(url: string): void;
  onFailure(url: string): void;
}) {
  const t = useMessages();
  return (
    <>
      {' '}
      {scan && (
        <label>
          {t('Search images by name')}{' '}
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      )}
      {scan?.limited && <p>{t('Only part of public/ is shown. The scan reached its limit.')}</p>}
      <div className="image-grid">
        {scan?.images
          .filter(({ path }) => path.toLowerCase().includes(query.trim().toLowerCase()))
          .map(({ url, path }) => (
            <button
              key={url}
              type="button"
              disabled={pending || failed.has(url)}
              aria-pressed={src === url}
              onClick={() => {
                onChoose(url);
              }}
            >
              <img
                alt=""
                loading="lazy"
                onError={() => onFailure(url)}
                referrerPolicy="no-referrer"
                src={new URL(url.slice(1), previewUrl).href}
              />
              {path.slice(1)}
              {failed.has(url) && t(' (unavailable)')}
            </button>
          ))}
      </div>
    </>
  );
}

function ImageUpload({
  markup,
  target,
  pending,
  choose,
  local,
  embed,
  onDecodeError,
}: {
  markup: string;
  target?: Selection;
  pending: boolean;
  choose(file: File): void;
  local?: LocalImage;
  embed: boolean;
  onDecodeError(): void;
}) {
  const t = useMessages();
  const replace = target?.tag === 'img';
  return markup ? (
    <div className="image-upload">
      <p>
        {t('Insert into selected {0}', target?.tag ?? '')} · {target?.source}
      </p>
      <strong>{markup.trimStart().startsWith('<svg') ? 'SVG' : 'HTML'}</strong>
      <pre style={{ whiteSpace: 'pre-wrap' }}>{markup}</pre>
    </div>
  ) : (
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
              onDecodeError();
            }}
          />
          <p>
            {embed
              ? t(
                  'Embed {0} in JSX · {1} bytes · no files overwritten',
                  local.file.name,
                  String(local.file.size),
                )
              : t('Save to {0}', 'public/assets/' + local.file.name)}
          </p>
          <p>
            {t(replace ? 'Replace selected {0}' : 'Insert into selected {0}', target?.tag ?? '')} ·{' '}
            {target?.source}
          </p>
          {!embed && <p>{t('Undo restores the JSX and keeps the imported file.')}</p>}
        </>
      )}
    </div>
  );
}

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
  const [scan, setScan] = useState<ImageScan>();
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const [query, setQuery] = useState('');
  const [embed, setEmbed] = useState(false);
  const [markup, setMarkup] = useState('');
  const [src, setSrc] = useState('');
  const [alt, setAlt] = useState('');
  const [decorative, setDecorative] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [local, setLocal] = useState<LocalImage>();
  useEffect(
    () => () => {
      if (local) URL.revokeObjectURL(local.url);
    },
    [local],
  );
  const receiveImage = useEffectEvent((file: File | null, pasted?: string) => {
    if (pending || dialog.current?.open || snapshot.interacting) return;
    openDialog();
    if (pasted === undefined) choose(file);
    else if (file && file.type !== 'image/svg+xml' && !/\.svg$/i.test(file.name))
      choose(file, true);
    else void readMarkup(file, pasted);
  });
  useEffect(() => editor.onImageDrop((file, pasted) => receiveImage(file, pasted)), [editor]);
  function choose(file: File | null, clipboard = false) {
    setMarkup('');
    setEmbed(clipboard);
    setSrc('');
    setLocal(undefined);
    setError('');
    const problem = imageFileError(file, clipboard);
    if (problem || !file) {
      setError(problem);
      return;
    }
    setLocal({ file, url: URL.createObjectURL(file) });
  }
  function openDialog() {
    setQuery('');
    setEmbed(false);
    setMarkup('');
    setTarget(snapshot.selection ?? undefined);
    setFailed(new Set());
    setScan(undefined);
    setSrc('');
    setAlt('');
    setDecorative(false);
    setError('');
    setLocal(undefined);
    dialog.current?.showModal();
  }
  async function readMarkup(file: File | null, pasted: string) {
    setPending(true);
    try {
      const text = file ? (file.size <= 32768 ? await file.text() : '') : pasted;
      clipboardMarkup(text);
      setMarkup(text);
    } catch {
      setError(
        'Paste one raster image or a static HTML or SVG element up to 32 KiB without scripts, styles or links.',
      );
    } finally {
      setPending(false);
    }
  }
  async function browseImages() {
    openDialog();
    setPending(true);
    try {
      const response = await fetch(config.annotationsUrl!, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'scan-images' }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load images.');
      setScan({ images: result.images.map(imagePath), limited: result.limited });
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
      if (markup) {
        await editor.writeImage(target, '', '', false, markup);
        dialog.current?.close();
        return;
      }
      const url = await prepareImage(config, editor.previewUrl, src, local);
      await editor.writeImage(
        target,
        url,
        replace ? undefined : decorative ? '' : alt.trim(),
        embed,
      );
      dialog.current?.close();
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(false);
    }
  }
  const destination = imageDestination(snapshot, target, markup);
  const { ready, replace } = destination;
  const hasImage = !!(markup || src || local) && !failed.has(src);
  const needsAlt = !markup && !replace && !decorative && !alt.trim();
  return (
    <>
      <div className="image-launch" ref={launch}>
        <Button
          size="sm"
          variant="secondary"
          label={t('Image assets')}
          onClick={() => void browseImages()}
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
              if (!pending && !markup)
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
                <ImageUpload
                  markup={markup}
                  target={target}
                  pending={pending}
                  choose={choose}
                  local={local}
                  embed={embed}
                  onDecodeError={() => {
                    setError('Cannot decode this image. Choose another file.');
                    setLocal(undefined);
                  }}
                />
                <ImageGallery
                  scan={scan}
                  query={query}
                  setQuery={setQuery}
                  pending={pending}
                  failed={failed}
                  src={src}
                  previewUrl={editor.previewUrl}
                  onChoose={(url) => {
                    setLocal(undefined);
                    setSrc(url);
                    setError('');
                  }}
                  onFailure={(url) =>
                    setFailed((current) => (current.has(url) ? current : new Set(current).add(url)))
                  }
                />
              </div>
              <footer>
                <div className="image-description">
                  <ImageDescription
                    destination={destination}
                    markup={markup}
                    alt={alt}
                    setAlt={setAlt}
                    decorative={decorative}
                    setDecorative={setDecorative}
                  />
                  {error && <span role="alert">{detailError(error)}</span>}
                </div>
                <Button
                  size="sm"
                  label={
                    markup ? t('Insert markup') : replace ? t('Replace image') : t('Insert image')
                  }
                  isDisabled={!ready || pending || !hasImage || needsAlt}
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

function imageDestination(snapshot: EditorSnapshot, target: Selection | undefined, markup: string) {
  const replace = target?.tag === 'img';
  const supported =
    target && (replace && !markup ? snapshot.selection?.plainImage : canContainImage(target.tag));
  const ready =
    supported &&
    !snapshot.selectionLocked &&
    !snapshot.insertTool &&
    canInsert(snapshot) &&
    snapshot.sourceReady &&
    snapshot.selectedIds.length === 1 &&
    target?.sharedInstances === 1 &&
    target.instanceId === snapshot.selection?.instanceId;
  return { ready, replace, unsupported: !!target && !supported };
}
function ImageDescription({
  destination: { unsupported, ready, replace },
  markup,
  alt,
  setAlt,
  decorative,
  setDecorative,
}: {
  destination: ReturnType<typeof imageDestination>;
  markup: string;
  alt: string;
  setAlt(value: string): void;
  decorative: boolean;
  setDecorative(value: boolean): void;
}) {
  const t = useMessages();
  return unsupported ? (
    <span>
      {replace
        ? t('Edit picture or srcSet sources in code.')
        : t('Choose an HTML container that accepts images.')}
    </span>
  ) : !ready ? (
    <span>{t('Select a single editable JSX container or image first.')}</span>
  ) : markup ? null : replace ? (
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
  );
}
