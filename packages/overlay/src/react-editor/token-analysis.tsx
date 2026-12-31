import { useEffect, useState } from 'react';
import type { TokenAnalysis } from '@tenaoshi/token-discovery';
import type { EditorSession } from './session.js';
import { Locations } from './token-discovery.js';
import { useMessages } from './language.js';
import './token-analysis.css';

type Selection = { kind: 'color' | 'spacing'; value: string };
function Highlight({
  editor,
  selection,
  clear,
}: {
  editor: EditorSession;
  selection: Selection;
  clear: () => void;
}) {
  const t = useMessages();
  const [result, setResult] = useState<{ count: number; limited: boolean } | null>();
  useEffect(() => {
    const controller = new AbortController();
    void editor.highlightToken(selection.kind, selection.value, controller.signal).then(
      (data) => setResult(data),
      () => setResult(null),
    );
    return () => {
      controller.abort();
      editor.clearTokenHighlights();
    };
  }, [editor, selection]);
  return (
    <div className="analysis-highlight">
      <span role="status">
        {selection.value} ·{' '}
        {result === null
          ? t('Preview unavailable')
          : result
            ? t('Visible matches: {0} · 5 seconds', result.count) +
              (result.limited ? ' · ' + t('Partial preview') : '')
            : t('Live preview')}
      </span>
      <button type="button" onClick={clear}>
        {t('Back to analysis')}
      </button>
    </div>
  );
}

export function AnalysisPanel({
  report,
  editor,
}: {
  report: TokenAnalysis;
  editor: EditorSession;
}) {
  const t = useMessages();
  const [selection, setSelection] = useState<Selection>();
  const { usage, spacing, palette, typography, duplicates } = report;
  const [section, setSection] = useState('palette');
  const sections = [
    ['palette', t('Colors'), palette.reduce((sum, g) => sum + g.length, 0)],
    ['spacing', t('Spacing'), spacing.steps.length],
    ['type', t('Typography'), typography.length],
    ['duplicates', t('Duplicate values'), duplicates.length],
    ['references', t('Variable references'), usage.references.length],
    ['other', t('Other variable references'), usage.otherReferences.length],
  ] as const;
  const highlight = (kind: Selection['kind'], value: string) => (
    <button
      type="button"
      aria-label={t('Highlight {0}', value)}
      onClick={() => setSelection({ kind, value })}
    >
      {t('Highlight')}
    </button>
  );
  return (
    <div className="token-analysis">
      {selection && (
        <Highlight selection={selection} editor={editor} clear={() => setSelection(undefined)} />
      )}
      <div hidden={!!selection}>
        <div className="analysis-usage">
          <strong>
            {t('Variable usage')} · {usage.percent === null ? '–' : usage.percent + '%'}
          </strong>
          <progress aria-label={t('Variable usage')} max={100} value={usage.percent ?? 0} />
          <span>
            {t(
              '{0} direct references · {1} literals · {2} named utilities excluded',
              usage.variables,
              usage.literals,
              usage.utilities,
            )}
          </span>
        </div>
        <div className="analysis-sections">
          {sections.map(([id, label, count]) => (
            <button
              type="button"
              key={id}
              aria-pressed={section === id}
              onClick={() => setSection(id)}
            >
              {label} · {count}
            </button>
          ))}
        </div>
        {!sections.find(([id]) => id === section)?.[2] && <p>{t('No matching styles.')}</p>}
        {section === 'palette' && palette.length > 0 && (
          <>
            <p>
              {t(
                '{0} similar groups · OKLab distance ≤ 0.03, equal opacity',
                palette.filter((g) => g.length > 1).length,
              )}
            </p>
            {palette.map((group) => (
              <div className="analysis-group" key={group[0].value}>
                {group.map(({ value, sites }) => (
                  <div className="analysis-row" key={value}>
                    <details>
                      <summary>
                        <span className="token-swatch" style={{ backgroundColor: value }} /> {value}{' '}
                        · {sites.length}
                      </summary>
                      <Locations sites={sites} />
                    </details>
                    {highlight('color', value)}
                  </div>
                ))}
              </div>
            ))}
          </>
        )}
        {section === 'spacing' && spacing.steps.length > 0 && (
          <>
            <p>
              {spacing.base
                ? t('Estimated step · {0}px', spacing.base)
                : t('No clear 4px or 8px step')}
            </p>
            {spacing.steps.map(({ value, px, sites }) => (
              <div className="analysis-row" key={value}>
                <details>
                  <summary>
                    <i style={{ width: Math.min(px, 96) }} /> {value} · {sites.length}{' '}
                    {spacing.base && px % spacing.base !== 0 && <strong>{t('Off scale')}</strong>}
                  </summary>
                  <Locations sites={sites} />
                </details>
                {highlight('spacing', value)}
              </div>
            ))}
          </>
        )}
        {section === 'type' && typography.length > 0 && (
          <>
            <p>{t('Size / weight / line height · same declaration block')}</p>
            {typography.map(({ size, weight, lineHeight, sites }) => (
              <details key={JSON.stringify([size, weight, lineHeight])}>
                <summary>
                  {size} / {weight || '–'} / {lineHeight || '–'} · {sites.length}
                </summary>
                <Locations sites={sites} />
              </details>
            ))}
          </>
        )}
        {section === 'duplicates' &&
          duplicates.map(({ value, sites }) => (
            <details key={value}>
              <summary>
                {value} · {[...new Set(sites.map((site) => site.property))].join(', ')}
              </summary>
              <Locations sites={sites} />
            </details>
          ))}
        {section === 'other' && usage.otherDeclarations > 0 && (
          <p>
            {t(
              'Compound values and other properties · {0} declarations excluded from usage. Each variable counts once per declaration.',
              usage.otherDeclarations,
            )}
          </p>
        )}
        {(section === 'references' || section === 'other') &&
          (section === 'other' ? usage.otherReferences : usage.references).map(
            ({ value, sites }) => (
              <details key={value}>
                <summary>
                  {value} · {sites.length}
                </summary>
                <Locations sites={sites} />
              </details>
            ),
          )}
      </div>
    </div>
  );
}
