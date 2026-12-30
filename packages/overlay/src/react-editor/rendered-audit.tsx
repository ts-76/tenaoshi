import { useEffect, useRef, useState } from 'react';
import type { EditorSession } from './session.js';
import { useMessages } from './language.js';
export function RenderedAudit({ editor }: { editor: EditorSession }) {
  const t = useMessages();
  const active = useRef<AbortController | null>(null);
  const [report, setReport] = useState<Awaited<ReturnType<EditorSession['auditPreview']>>>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => active.current?.abort(), [editor]);
  async function check() {
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setFailed(false);
    setReport(undefined);
    try {
      const data = await editor.auditPreview(controller.signal);
      if (!controller.signal.aborted) setReport(data);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }
  return (
    <div className="rendered-audit">
      <button type="button" disabled={pending} onClick={() => void check()}>
        {t(pending ? 'Checking current preview…' : 'Check current preview')}
      </button>
      {failed && <p role="alert">{t('Could not check the preview. Try again after it loads.')}</p>}
      {report && (
        <>
          <p role="status">
            {t('Preview contrast pairs: {0} · unresolved: {1}', report.checked, report.unresolved)}
          </p>
          {report.limited && <p>{t('Accessibility scan reached its limit.')}</p>}
          {report.findings.slice(0, 50).map(({ tag, source, ratio, size, threshold }, i) => (
            <p key={i}>
              <code>
                {source} {'<' + tag + '>'}
              </code>
              {ratio === null
                ? ' · ' + t('Unknown contrast')
                : ratio < threshold
                  ? ' · ' + t('Contrast') + ' ' + ratio.toFixed(2) + ' < ' + threshold + ':1'
                  : ''}
              {size < 12 ? ' · ' + t('Small text (advisory)') + ' ' + size.toFixed(1) + 'px' : ''}
            </p>
          ))}
          {report.findings.length > 50 && (
            <p>{t('Showing 50 of {0} preview findings', report.findings.length)}</p>
          )}
        </>
      )}
    </div>
  );
}
