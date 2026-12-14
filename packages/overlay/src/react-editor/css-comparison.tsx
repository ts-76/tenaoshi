import { useMessages } from './language.js';
import { useEffect, useRef, useState } from 'react';
import {
  trustedWindowMessage,
  type AnnotationAnchor,
  type AnnotationReviewGroup,
} from '@tenaoshi/core';
import { comparisonUrl, validPagePath } from './responsive-boards.js';

type Props = {
  patch?: AnnotationReviewGroup['css'];
  jsx?: AnnotationReviewGroup['jsx'];
  revision: number;
  previewUrl: string;
  previewSuffix: string;
  path: string;
  anchor?: AnnotationAnchor;
  verify: (signal: AbortSignal) => Promise<boolean>;
};

export function CssComparison(props: Props) {
  const t = useMessages();

  const [width, setWidth] = useState(0);
  const path = props.anchor?.url ?? props.path;
  if (!validPagePath(path)) return null;
  // Keep the live query and fragment out of stored anchors and unrelated routes.
  const url = comparisonUrl(props.previewUrl, path, path === props.path ? props.previewSuffix : '');
  return (
    <div className="css-comparison">
      <button type="button" aria-expanded={!!width} onClick={() => setWidth(width ? 0 : 390)}>
        {width ? t('Close comparison') : props.jsx ? t('Compare JSX') : t('Compare CSS')}
      </button>
      {width > 0 && (
        <>
          <label>
            {t('Preview width')}{' '}
            <select value={width} onChange={(e) => setWidth(Number(e.target.value))}>
              <option value={390}>Mobile · 390 px</option>
              <option value={768}>Tablet · 768 px</option>
              <option value={1280}>Desktop · 1280 px</option>
            </select>
          </label>
          <p>{path} · This change only. Each view loads the app separately.</p>
          <Comparison
            key={JSON.stringify([
              width,
              url,
              props.revision,
              props.anchor?.source,
              props.anchor?.x,
              props.anchor?.y,
            ])}
            {...props}
            url={url}
            width={width}
          />
        </>
      )}
    </div>
  );
}

function Comparison({
  anchor,
  patch,
  jsx,
  url,
  width,
  verify,
}: Props & { width: number; url: string }) {
  const t = useMessages();

  const [status, setStatus] = useState<'checking' | 'loading' | 'ready' | 'error'>('checking');
  const before = useRef<HTMLIFrameElement>(null);
  const after = useRef<HTMLIFrameElement>(null);
  const check = useRef(verify);
  const origin = new URL(url).origin;
  function move(direction: number) {
    for (const frame of [before.current, after.current]) {
      frame?.contentWindow?.postMessage(
        {
          type: 'tenaoshi:comparison-scroll',
          direction,
          x: anchor?.x,
          y: anchor?.y,
          source: anchor?.source,
        },
        origin,
      );
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    const completed = new Set<Window>();
    // Each frame waits independently under the original comparison deadline.
    const retries = new Map<Window, number>();
    function requestCss(target: Window) {
      target.postMessage(
        {
          type: 'tenaoshi:compare-css',
          patch,
          jsx,
          suffix: new URL(url).search + new URL(url).hash,
          path: new URL(url).pathname.replace(/^\/__tenaoshi_proxy__(?=\/|$)/, '') || '/',
          after: target === after.current?.contentWindow,
        },
        new URL(url).origin,
      );
    }
    const timer = setTimeout(() => {
      controller.abort();
      setStatus('error');
    }, 15000);
    function receive(event: MessageEvent) {
      const target = [before.current, after.current].find((frame) =>
        trustedWindowMessage(event, frame?.contentWindow, url),
      )?.contentWindow;
      if (!target) return;
      if (event.data.type === 'tenaoshi:ready') {
        if (completed.has(target)) {
          setStatus('error');
          return;
        }
        requestCss(target);
      } else if (event.data.type === 'tenaoshi:css-pending') {
        if (completed.has(target) || retries.has(target)) return;
        retries.set(
          target,
          window.setTimeout(() => {
            retries.delete(target);
            if (!controller.signal.aborted && !completed.has(target)) requestCss(target);
          }, 150),
        );
      } else if (event.data.type === 'tenaoshi:css-result') {
        if (event.data.ok !== true) {
          setStatus('error');
          return;
        }
        completed.add(target);
        if (completed.size === 2) {
          clearTimeout(timer);
          move(0);
          setStatus('ready');
        }
      }
    }
    window.addEventListener('message', receive);
    void check
      .current(controller.signal)
      .then((ok) => {
        if (!controller.signal.aborted) setStatus(ok ? 'loading' : 'error');
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus('error');
      });
    return () => {
      controller.abort();
      clearTimeout(timer);
      retries.forEach((id) => window.clearTimeout(id));
      window.removeEventListener('message', receive);
    };
  }, [url, patch, jsx]);
  if (status === 'error')
    return (
      <p role="alert" className="staged-error">
        {t(
          jsx
            ? 'Cannot match the live JSX, route or styles. Review the source diff instead.'
            : 'Cannot verify this route or stylesheet. Reopen the review to check for stale changes.',
        )}{' '}
      </p>
    );
  const scale = Math.min(1, 336 / width);
  return (
    <>
      {status === 'ready' && (
        <div role="group" aria-label={t('Scroll both previews')}>
          <button type="button" onClick={() => move(-1)}>
            {t('Page up')}{' '}
          </button>
          <button type="button" onClick={() => move(0)}>
            {t('Show annotation')}{' '}
          </button>
          <button type="button" onClick={() => move(1)}>
            {t('Page down')}{' '}
          </button>
        </div>
      )}
      {status !== 'ready' && <p role="status">{t('Checking preview…')}</p>}
      {status !== 'checking' && (
        <div className="css-pair" style={{ visibility: status === 'ready' ? 'visible' : 'hidden' }}>
          {['Before', 'After'].map((label, index) => (
            <div key={label}>
              <strong>{t(label)}</strong>
              <div style={{ width: width * scale, height: 800 * scale, overflow: 'hidden' }}>
                <iframe
                  title={label + (jsx ? ' JSX' : ' CSS')}
                  inert
                  tabIndex={-1}
                  src={url}
                  ref={index ? after : before}
                  style={{
                    border: 0,
                    width,
                    height: 800,
                    transformOrigin: 'top left',
                    transform: 'scale(' + scale + ')',
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
