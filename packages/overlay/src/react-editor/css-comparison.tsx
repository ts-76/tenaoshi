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

export function Comparison({
  measure = false,
  anchor,
  patch,
  jsx,
  url,
  width,
  verify,
}: Pick<Props, 'anchor' | 'patch' | 'jsx'> & { width: number; url: string } & (
    | { measure: true; verify?: never }
    | { measure?: false; verify: Props['verify'] }
  )) {
  const [impact, setImpact] = useState<{
    checked: number;
    skipped: number;
    count: number;
    examples: string[];
  }>();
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
          measure,
          width,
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
      if (!target || controller.signal.aborted) return;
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
        if (measure && target === after.current?.contentWindow) {
          const result = event.data.impact;
          if (
            !result ||
            ![result.checked, result.skipped, result.count].every(Number.isSafeInteger) ||
            !Array.isArray(result.examples) ||
            !result.examples.every((x: unknown) => typeof x === 'string')
          ) {
            controller.abort();
            setStatus('error');
            return;
          }
          setImpact(result);
        }
        if (event.data.ok !== true) {
          controller.abort();
          setStatus('error');
          return;
        }
        completed.add(target);
        if (completed.size === 2) {
          clearTimeout(timer);
          if (!measure) move(0);
          setStatus('ready');
        }
      }
    }
    window.addEventListener('message', receive);
    void (check.current ? check.current(controller.signal) : Promise.resolve(true))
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
  }, [url, patch, jsx, measure, width]);
  if (status === 'error')
    return (
      <p role="alert" className="staged-error">
        {t(
          measure
            ? 'Unverified. Could not load or confirm this page and stylesheet.'
            : jsx
              ? 'Cannot match the live JSX, route or styles. Review the source diff instead.'
              : 'Cannot verify this route or stylesheet. Reopen the review to check for stale changes.',
        )}{' '}
      </p>
    );
  const scale = Math.min(1, 336 / width);
  return (
    <>
      {status === 'ready' && impact && (
        <>
          <p role="status">
            {impact.checked
              ? t('{0} changed among {1} checked elements', impact.count, impact.checked)
              : t('Unverified. No visible matching elements.')}
            {impact.skipped > 0 && ' · ' + t('{0} unverified', impact.skipped)}
          </p>
          {impact.examples.length > 0 && (
            <ul>
              {impact.examples.map((example, index) => (
                <li key={index}>{example}</li>
              ))}
            </ul>
          )}
          <p>
            {t(
              'Snapshot of up to 500 elements. Shows the first changed style for up to 50 elements.',
            )}
            {patch?.property.startsWith('--') &&
              ' ' + t('Token checks cover common colors, type, spacing and dimensions only.')}
          </p>
        </>
      )}
      {status === 'ready' && (
        <div role="group" aria-label={t('Scroll both previews')}>
          <button type="button" onClick={() => move(-1)}>
            {t('Page up')}{' '}
          </button>
          {!measure && (
            <button type="button" onClick={() => move(0)}>
              {t('Show annotation')}{' '}
            </button>
          )}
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
