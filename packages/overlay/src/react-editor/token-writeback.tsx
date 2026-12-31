import { useState } from 'react';
import type { TokenRefactor } from '@tenaoshi/token-discovery';
import type { SourcePreviewFile } from '@tenaoshi/core';
import { SourceDiff } from './staged-controls.js';
import { useMessages, detailError } from './language.js';

type Preview = {
  files: SourcePreviewFile[];
  review: string;
  definitions: number;
  references: number;
};
export type WritebackRequest = (
  operation: TokenRefactor,
  review?: string,
) => Promise<Preview | { applied: true }>;
export function TokenWritebackPanel({
  operation,
  submit,
  done,
}: {
  operation: TokenRefactor;
  submit: WritebackRequest;
  done: () => void;
}) {
  const t = useMessages();
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState('');
  async function run() {
    setError('');
    try {
      const result = await submit(operation, preview?.review);
      if ('applied' in result) done();
      else setPreview(result);
    } catch (e) {
      setPreview(undefined);
      setError(detailError(e instanceof Error ? e.message : String(e)));
    }
  }
  return (
    <div className="token-writeback">
      {preview && (
        <>
          <p>
            {t('CSS definitions: {0} · references: {1}', preview.definitions, preview.references)}
          </p>
          <SourceDiff files={preview.files} />
          <p>{t('Undo restores CSS only. Save the updated draft separately.')}</p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button type="button" onClick={() => void run()}>
        {t(preview ? 'Apply CSS and stage draft' : 'Review CSS changes')}
      </button>
      {preview && (
        <button type="button" onClick={() => setPreview(undefined)}>
          {t('Cancel')}
        </button>
      )}
    </div>
  );
}
