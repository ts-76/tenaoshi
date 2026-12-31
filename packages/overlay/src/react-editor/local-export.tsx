import { BoardRegression } from './board-regression-review.js';
import type { BoardBaseline, BoardAction } from './board-regression.js';
import { useMessages, detailError } from './language.js';
import { useState, useEffect } from 'react';

// A single image page. All stream lengths and xref offsets count encoded bytes.
export function imagePdf(jpeg: Uint8Array<ArrayBuffer>, width: number, height: number) {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const offsets: number[] = [];
  const encoder = new TextEncoder();
  let length = 0;
  function append(data: string | Uint8Array<ArrayBuffer>) {
    const bytes = typeof data === 'string' ? encoder.encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  }
  function object(body: string) {
    offsets.push(length);
    append(`${offsets.length} 0 obj\n${body}\n`);
  }
  const w = width * 0.75,
    h = height * 0.75;
  append('%PDF-1.4\n');
  object('<< /Type /Catalog /Pages 2 0 R >>\nendobj');
  object('<< /Type /Pages /Count 1 /Kids [3 0 R] >>\nendobj');
  object(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Img 4 0 R >> >> /Contents 5 0 R >>\nendobj`,
  );
  object(
    `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream`,
  );
  append(jpeg);
  append('\nendstream\nendobj\n');
  const commands = `q ${w} 0 0 ${h} 0 0 cm /Img Do Q\n`;
  object(`<< /Length ${commands.length} >>\nstream\n${commands}endstream\nendobj`);
  const start = length;
  append('xref\n0 6\n0000000000 65535 f \n');
  for (const offset of offsets) append(String(offset).padStart(10, '0') + ' 00000 n \n');
  append(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}

function encode(img: HTMLImageElement, format: string) {
  const width = img.naturalWidth,
    height = img.naturalHeight;
  if (format === 'PNG') return img.src;
  if (format === 'SVG')
    return new Blob(
      [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><image width="${width}" height="${height}" href="${img.src}"/></svg>`,
      ],
      { type: 'image/svg+xml' },
    );
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d')!;
  context.fillStyle = 'white';
  context.fillRect(0, 0, width, height);
  context.drawImage(img, 0, 0);
  const jpeg = canvas.toDataURL('image/jpeg', 0.94);
  if (!jpeg.startsWith('data:image/jpeg;base64,')) throw Error('JPEG encoding failed.');
  if (format === 'JPEG') return jpeg;
  const bytes = Uint8Array.from(atob(jpeg.split(',')[1]), (c) => c.charCodeAt(0));
  return imagePdf(bytes, width, height);
}

export function LocalExport({
  target,
  url,
  close,
  boardKey,
  boardLabel,
  baselines,
  dispatchBoard,
}: {
  boardKey?: string;
  boardLabel?: string;
  baselines: BoardBaseline[];
  dispatchBoard: (action: BoardAction) => void;
  target: string;
  url: string;
  close: () => void;
}) {
  const t = useMessages();
  const [format, setFormat] = useState('PNG');
  const [img, loaded] = useState<HTMLImageElement>();
  const [link, ready] = useState('');
  const [error, fail] = useState('');
  useEffect(() => {
    if (!img) return;
    try {
      const encoded = encode(img, format);
      if (typeof encoded === 'string') {
        ready(encoded);
        return;
      }
      const href = URL.createObjectURL(encoded);
      ready(href);
      return () => URL.revokeObjectURL(href);
    } catch {
      fail('This format could not be encoded. Choose another format.');
    }
  }, [img, format]);
  return (
    <div className="staged-dialog-body">
      <header>
        <h2>
          {t(target)} · {format} {img && `· ${img.naturalWidth} × ${img.naturalHeight} px`}
        </h2>
        <button onClick={close}>{t('Close')}</button>
      </header>
      <div className="staged-review">
        <img
          style={{ maxWidth: '100%', maxHeight: '50vh', objectFit: 'contain' }}
          src={url}
          alt={t('Export preview')}
          onLoad={(e) => loaded(e.currentTarget)}
          onError={() => fail('Could not decode the preview.')}
        />
        {boardKey && boardLabel && img && (
          <BoardRegression
            boardKey={boardKey}
            image={img}
            boardLabel={boardLabel}
            baselines={baselines}
            dispatchBoard={dispatchBoard}
          />
        )}
        {error && <p role="alert">{detailError(error)}</p>}
        <p>
          {format === 'SVG'
            ? t('SVG embeds the PNG capture. Shapes and text are rasterized.')
            : format === 'PDF'
              ? t('One page with a JPEG image at 96 pixels per inch.')
              : format === 'JPEG'
                ? t('Lossy JPEG on white.')
                : t('Lossless capture at the displayed resolution.')}
        </p>
      </div>
      <footer>
        <label>
          {t('Format')}{' '}
          <select
            value={format}
            onChange={(e) => {
              if (e.target.value === format) return;
              ready('');
              fail('');
              setFormat(e.target.value);
            }}
          >
            {['PNG', 'JPEG', 'SVG', 'PDF'].map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
        {link && (
          <a href={link} download={target + '.' + format.toLowerCase()}>
            {t('Save {0}', format)}
          </a>
        )}
      </footer>
    </div>
  );
}
