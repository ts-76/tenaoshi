import { useMessages } from './language.js';
import { useState, useEffect, useId, useRef } from 'react';
import type { EditorSession } from './session.js';

export function PreviewAccess({
  sharing,
  onChange,
}: {
  sharing: EditorSession['sharing'];
  onChange: (enabled: boolean) => void;
}) {
  const t = useMessages();
  const captureBlock = useId();

  const supported = typeof globalThis.crypto?.randomUUID === 'function';
  const [enabled, setEnabled] = useState(false);
  const [pending, setPending] = useState(false);
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof sharing.capture>>>();
  const dialog = useRef<HTMLDialogElement>(null);
  const [decoded, setDecoded] = useState(false);
  useEffect(() => {
    if (preview) dialog.current?.showModal();
  }, [preview]);
  const [notice, setNotice] = useState('');
  useEffect(
    () => () => {
      sharing.enable(false);
      onChange(false);
    },
    [sharing, onChange],
  );
  async function capture() {
    sharing.clearImage();
    setNotice('');
    setDecoded(false);
    setPending(true);
    try {
      setPreview(await sharing.capture());
    } catch {
      setNotice('Capture unavailable. Choose this editor tab in Chromium.');
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="preview-access">
      <label>
        <input
          type="checkbox"
          disabled={!supported}
          checked={enabled}
          onChange={(e) => {
            sharing.enable(e.target.checked);
            setEnabled(e.target.checked);
            onChange(e.target.checked);
            setPreview(undefined);
            setNotice('');
          }}
        />{' '}
        {t('Share with MCP')}{' '}
      </label>
      {!enabled && (
        <p id={captureBlock} className="panel-message">
          {t(
            supported
              ? 'Preview sharing is off. Turn on Share with MCP in this tab to capture a board.'
              : 'Use localhost or HTTPS to share a preview.',
          )}
        </p>
      )}
      <button
        type="button"
        onClick={capture}
        disabled={!enabled || pending}
        aria-describedby={!enabled ? captureBlock : undefined}
      >
        {t('Capture board')}
      </button>
      {enabled && (
        <>
          <div>
            {t(
              'Shares layer tags, selection, source location, layout, selected styles and matching CSS declarations. Images require approval.',
            )}{' '}
          </div>
          {preview && (
            <dialog
              className="staged-dialog preview-review"
              ref={dialog}
              aria-label={t('Review board image')}
              onClose={() => setPreview(undefined)}
            >
              <div className="staged-dialog-body">
                <header>
                  {t('Check the full-size image for sensitive content before sharing.')}
                </header>
                <div
                  className="preview-review-scroll"
                  role="region"
                  aria-label={t('Full-size board')}
                  tabIndex={0}
                >
                  <img
                    alt={t('Board to share')}
                    src={'data:image/jpeg;base64,' + preview.data}
                    onLoad={() => setDecoded(true)}
                  />
                </div>
                <footer>
                  <button type="button" onClick={() => dialog.current?.close()}>
                    {t('Cancel')}{' '}
                  </button>
                  <button
                    type="button"
                    disabled={!decoded}
                    onClick={() => {
                      try {
                        preview.approve();
                        setNotice('Image shared for up to 60 seconds.');
                      } catch {
                        setNotice('Preview changed or expired. Capture again.');
                      }
                      dialog.current?.close();
                    }}
                  >
                    {t('Share image')}{' '}
                  </button>
                </footer>
              </div>
            </dialog>
          )}
          <div role="status">{t(notice)}</div>
        </>
      )}
    </div>
  );
}
