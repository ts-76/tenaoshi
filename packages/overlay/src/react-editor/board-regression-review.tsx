import { useMemo, useCallback, useState } from 'react';
import {
  canCompareBoard,
  fitsBoardBudget,
  type BoardAction,
  type BoardBaseline,
} from './board-regression.js';
import { PixelComparison } from './visual-regression-review.js';
import { useMessages } from './language.js';

function readPixels(image: HTMLImageElement, size?: BoardBaseline['pixels']) {
  const canvas = document.createElement('canvas');
  canvas.width = size?.width ?? image.naturalWidth;
  canvas.height = size?.height ?? image.naturalHeight;
  try {
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  } catch {
    return null;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export function BoardRegression({
  image,
  boardKey,
  boardLabel,
  baselines,
  dispatchBoard,
}: {
  image: HTMLImageElement;
  boardKey: string;
  boardLabel: string;
  baselines: BoardBaseline[];
  dispatchBoard: (action: BoardAction) => void;
}) {
  const t = useMessages();
  const [saved, mark] = useState(false);
  const [failed, fail] = useState(false);
  const allowed = canCompareBoard(image.naturalWidth, image.naturalHeight);
  const baseline = baselines.find((entry) => entry.key === boardKey);
  const before = baseline?.pixels;
  const fits = fitsBoardBudget(baselines, image.naturalWidth, image.naturalHeight);
  const after = useMemo(
    () => (allowed && before && !saved ? readPixels(image, before) : undefined),
    [allowed, saved, image, before],
  );
  const scaled =
    !!after && (image.naturalWidth !== after.width || image.naturalHeight !== after.height);
  const onCompare = useCallback(
    (changed: number) => dispatchBoard({ type: 'compare', key: boardKey, changed, scaled }),
    [dispatchBoard, boardKey, scaled],
  );
  return (
    <section className="board-regression">
      {scaled && (
        <p>
          {t(
            'Capture resolution changed. Scaling to the baseline can introduce pixel differences.',
          )}
        </p>
      )}
      {before && after && <PixelComparison before={before} after={after} onCompare={onCompare} />}
      {!baseline && allowed && !fits && (
        <p role="status">{t('Baseline storage full. Clear a baseline to continue.')}</p>
      )}
      {saved && (
        <p role="status">{t('Baseline kept in this tab. Export this board again to compare.')}</p>
      )}
      {(!allowed || failed || after === null) && (
        <p>{t('Cannot compare this capture. Try a smaller board.')}</p>
      )}
      {baseline ? (
        <button
          type="button"
          onClick={() => {
            dispatchBoard({ type: 'remove', key: boardKey });
            mark(false);
          }}
        >
          {t('Clear baseline')}
        </button>
      ) : (
        fits && (
          <button
            type="button"
            onClick={() => {
              const pixels = readPixels(image);
              fail(!pixels);
              if (pixels) {
                dispatchBoard({
                  type: 'keep',
                  baseline: { key: boardKey, label: boardLabel, pixels },
                });
                mark(true);
              }
            }}
          >
            {t('Keep as baseline')}
          </button>
        )
      )}
      {baselines.length > 0 && (
        <details>
          <summary>{t('Board baselines · {0}', baselines.length)}</summary>
          <ul className="organize-list">
            {baselines.map(({ key, label, pixels, result }) => (
              <li key={key} style={{ overflowWrap: 'anywhere' }}>
                <span>{key === boardKey ? <strong>{label}</strong> : label}</span>
                <div>
                  {result
                    ? t(
                        'Last comparison · {0}/{1} px',
                        result.changed,
                        pixels.width * pixels.height,
                      )
                    : t('Awaiting comparison')}
                  {result?.scaled && ' · ' + t('Scaled capture')}
                </div>
                {key !== boardKey && (
                  <button type="button" onClick={() => dispatchBoard({ type: 'remove', key })}>
                    {t('Remove baseline')}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {baselines.length > 1 && (
            <button
              type="button"
              onClick={() => {
                dispatchBoard({ type: 'clear' });
                mark(false);
              }}
            >
              {t('Clear all baselines')}
            </button>
          )}
        </details>
      )}
    </section>
  );
}
