import { useState, useEffect } from 'react';
import type { EditorSession } from './session.js';

export function PreviewAccess({
  sharing,
  onChange,
}: {
  sharing: EditorSession['sharing'];
  onChange: (enabled: boolean) => void;
}) {
  const [enabled, setEnabled] = useState(false);
  const [pending, setPending] = useState(false);
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof sharing.capture>>>();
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
          checked={enabled}
          onChange={(e) => {
            sharing.enable(e.target.checked);
            setEnabled(e.target.checked);
            onChange(e.target.checked);
            setPreview(undefined);
            setNotice('');
          }}
        />{' '}
        Share with MCP
      </label>
      {enabled && (
        <>
          <div>
            Shares layer tags, selection, source location and layout. Images require approval.
          </div>
          {preview ? (
            <>
              <img alt="Board to share" src={'data:image/jpeg;base64,' + preview.data} />
              <div>Check for sensitive content before sharing.</div>
              <button
                type="button"
                onClick={() => {
                  try {
                    preview.approve();
                    setNotice('Image shared for up to 60 seconds.');
                  } catch {
                    setNotice('Preview changed or expired. Capture again.');
                  }
                  setPreview(undefined);
                }}
              >
                Share image
              </button>
              <button type="button" onClick={() => setPreview(undefined)}>
                Cancel
              </button>
            </>
          ) : (
            <button type="button" onClick={capture} disabled={pending}>
              Capture board
            </button>
          )}
          <div role="status">{notice}</div>
        </>
      )}
    </div>
  );
}
