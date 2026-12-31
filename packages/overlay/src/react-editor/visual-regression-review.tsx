import { useEffect, useMemo, useRef, useState } from 'react';
import { useMessages } from './language.js';
import { checkPng, pixelDiff, type Pixels } from './visual-regression.js';

function usePng(file?: File) {
  const [result, setResult] = useState<{ file: File; pixels: ImageData | null }>();
  useEffect(() => {
    if (!file) {
      setResult(undefined);
      return;
    }
    let active = true;
    async function load(input: File) {
      const header = new DataView(await input.slice(0, 24).arrayBuffer());
      if (!checkPng(header, input.size)) throw Error();
      if (!active) return;
      const image = await createImageBitmap(input);
      try {
        if (!active) return;
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        setResult({ file: input, pixels: context.getImageData(0, 0, image.width, image.height) });
      } finally {
        image.close();
      }
    }
    void load(file).catch(() => {
      if (active) setResult({ file, pixels: null });
    });
    return () => {
      active = false;
    };
  }, [file]);
  return result && result.file === file ? result.pixels : undefined;
}

function Picture({ image, label, full }: { image: Pixels; label: string; full: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = ref.current!.getContext('2d')!;
    const pixels = context.createImageData(image.width, image.height);
    pixels.data.set(image.data);
    context.putImageData(pixels, 0, 0);
  }, [image]);
  return (
    <div style={{ overflow: 'auto', maxHeight: 360, minWidth: 0 }}>
      <canvas
        ref={ref}
        width={image.width}
        height={image.height}
        role="img"
        aria-label={label}
        style={{ display: 'block', maxWidth: full ? 'none' : '100%' }}
      />
    </div>
  );
}

export function VisualRegressionReview() {
  const t = useMessages();
  const [first, setFirst] = useState<File>();
  const [last, setLast] = useState<File>();
  const [reset, setReset] = useState(0);
  const before = usePng(first),
    after = usePng(last);
  const labels = ['Before PNG', 'After PNG'];
  return (
    <details className="visual-regression-review">
      <summary>{t('Visual regression review')}</summary>
      <p>{t('Use PNGs of the same board at the same zoom. Images stay in this panel.')}</p>
      {[setFirst, setLast].map((set, i) => {
        const image = i ? after : before;
        return (
          <label key={reset + '-' + i} style={{ display: 'grid', gap: 4 }}>
            {t(labels[i])}
            <input
              type="file"
              aria-label={t(labels[i])}
              accept="image/png"
              style={{ maxWidth: '100%' }}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                if (file) {
                  set(file);
                }
              }}
            />
            {image && (
              <small>
                {image.width} × {image.height}
              </small>
            )}
          </label>
        );
      })}
      {(before === null || after === null) && (
        <p role="alert">
          {t('Choose a valid PNG up to 16 MiB, 8192 px per side and 8,388,608 pixels.')}
        </p>
      )}
      {before && after && <PixelComparison before={before} after={after} />}
      {(first || last) && (
        <button
          type="button"
          onClick={() => {
            setReset(reset + 1);
            setFirst(undefined);
            setLast(undefined);
          }}
        >
          {t('Clear images')}
        </button>
      )}
    </details>
  );
}

export function PixelComparison({
  before,
  after,
  onCompare,
}: {
  before: Pixels;
  after: Pixels;
  onCompare?: (changed: number) => void;
}) {
  const t = useMessages();
  const [mode, setMode] = useState(2);
  const [full, setFull] = useState(false);
  const diff = useMemo(() => (before && after ? pixelDiff(before, after) : null), [before, after]);
  const labels = ['Before PNG', 'After PNG', 'Pixel differences'];
  useEffect(() => {
    if (diff) onCompare?.(diff.changed);
  }, [diff, onCompare]);
  const total = diff ? diff.width * diff.height : 0;
  return !diff ? (
    <p role="alert">{t('Use images with matching dimensions.')}</p>
  ) : (
    <>
      <p role="status">
        {t(
          'Changed pixels · {0}/{1} ({2}%)',
          diff.changed,
          total,
          Number(((100 * diff.changed) / total).toFixed(6)),
        )}
      </p>
      <div className="organize-actions">
        {labels.map((label, i) => (
          <button key={label} type="button" aria-pressed={mode === i} onClick={() => setMode(i)}>
            {t(label)}
          </button>
        ))}
        <button type="button" aria-pressed={full} onClick={() => setFull(!full)}>
          {t('Actual pixel size')}
        </button>
      </div>
      <Picture image={[before, after, diff][mode]} label={t(labels[mode])} full={full} />
      {mode === 2 && <small>{t('Changed pixels appear in pink.')}</small>}
    </>
  );
}
