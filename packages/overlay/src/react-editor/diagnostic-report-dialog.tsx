import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import type { DiagnosticReportData } from './diagnostic-report.js';
import { useMessages } from './language.js';
import './diagnostic-report.css';

const sections = [
  ['environment', 'Environment and version'],
  ['connection', 'Connection status'],
  ['diagnostics', 'Diagnostic checks'],
  ['errorCodes', 'Error codes'],
  ['timings', 'Processing time'],
] as const;
type Section = (typeof sections)[number][0];

export function DiagnosticReport({
  report,
  onClose,
}: {
  report: DiagnosticReportData;
  onClose: () => void;
}) {
  const t = useMessages();
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [excluded, setExcluded] = useState<Section[]>([]);
  const [copy, setCopy] = useState<{ json: string; succeeded: boolean }>();
  const included = sections.filter(([key]) => !excluded.includes(key));
  const json = JSON.stringify(
    Object.fromEntries(included.map(([key]) => [key, report[key]])),
    null,
    2,
  );
  const empty = included.length === 0;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function copyReport() {
    try {
      await navigator.clipboard.writeText(json);
      setCopy({ json, succeeded: true });
    } catch {
      setCopy({ json, succeeded: false });
    }
  }

  function saveReport() {
    const link = document.createElement('a');
    link.href = `data:application/json;charset=utf-8,${encodeURIComponent(json)}`;
    link.download = 'tenaoshi-diagnostic-report.json';
    link.click();
  }

  return (
    <dialog
      ref={dialog}
      className="staged-dialog diagnostic-report"
      aria-labelledby={heading}
      onClose={onClose}
    >
      <div className="staged-dialog-body">
        <header>
          <h2 id={heading}>{t('Diagnostic report')}</h2>
          <Button
            label={t('Close')}
            size="sm"
            variant="ghost"
            onClick={() => dialog.current?.close()}
          />
        </header>
        <div className="staged-review">
          <fieldset>
            <legend>{t('Include in report')}</legend>
            {sections.map(([key, label]) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={!excluded.includes(key)}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    setExcluded((previous) =>
                      checked ? previous.filter((item) => item !== key) : [...previous, key],
                    );
                    setCopy(undefined);
                  }}
                />
                {t(label)}
              </label>
            ))}
          </fieldset>
          <pre aria-label={t('Report JSON')} tabIndex={0}>
            {json}
          </pre>
          <p role="status">
            {copy?.json === json &&
              t(
                copy.succeeded
                  ? 'Report copied.'
                  : 'Could not copy the report. Select the JSON or save it.',
              )}
          </p>
        </div>
        <footer>
          <Button
            label={t('Copy JSON')}
            size="sm"
            variant="secondary"
            isDisabled={empty}
            onClick={copyReport}
          />
          <Button
            label={t('Save JSON')}
            size="sm"
            variant="secondary"
            isDisabled={empty}
            onClick={saveReport}
          />
        </footer>
      </div>
    </dialog>
  );
}
