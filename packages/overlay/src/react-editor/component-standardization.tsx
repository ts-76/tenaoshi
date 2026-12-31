import { useState } from 'react';
import type { EditorConfig } from '../editor-html.js';
import type { SourcePreviewFile } from '@tenaoshi/core';
import { SourceDiff } from './staged-controls.js';
import { useMemo } from 'react';
import {
  standardizeComponents,
  suggestVariantAxis,
  suggestVariantGrids,
  type VariantAxis,
  type MultiAxisConsolidation,
  type ComponentCatalog,
  type StandardizationCandidate,
} from '@tenaoshi/token-discovery';
import { useMessages } from './language.js';

type Prop = NonNullable<StandardizationCandidate['propDifferences'][number]['left']>;
type Style = NonNullable<StandardizationCandidate['styleDifferences'][number]['left']>;

type ReviewProps = {
  config: EditorConfig;
  snapshot: string;
  pending: (busy: boolean) => void;
  done: () => void;
};
export function ComponentStandardization({
  catalog,
  ...review
}: { catalog: ComponentCatalog } & ReviewProps) {
  const t = useMessages();
  const { candidates, limited } = useMemo(() => standardizeComponents(catalog), [catalog]);
  const grids = useMemo(() => suggestVariantGrids(catalog), [catalog]);
  const prop = (item?: Prop) =>
    item ? [t(item.required ? 'Required prop' : 'Optional prop'), ...item.values].join(' | ') : '—';
  const style = (item?: Style) =>
    item
      ? item.values
          .map(
            (v) => (item.prop ? item.prop + '=' + v.label + ' → ' : '') + JSON.stringify(v.value),
          )
          .join(', ')
      : '—';
  return (
    <details className="component-standardization">
      <summary>
        {t('Consolidation candidates')} · {candidates.length + grids.length}
        {limited && ' · ' + t('Partial scan')}
      </summary>
      {grids.map((grid) => (
        <details key={JSON.stringify(grid.members) + grid.file} className="variant-grid">
          <summary>
            {t('Two-axis variant')} · {grid.members.join(' / ')}
          </summary>
          <small>{grid.file}</small>
          <Consolidate
            {...review}
            file={grid.file}
            left={grid.members[0]}
            right={grid.members[3]}
            grid={grid}
          />
        </details>
      ))}
      {!grids.length && !candidates.length && <p>{t('No consolidation candidates.')}</p>}
      {candidates.map(
        ({
          left,
          right,
          sharedStyles,
          commonProps,
          identicalBody,
          partialApi,
          propDifferences,
          styleDifferences,
        }) => (
          <details key={JSON.stringify([left, right])}>
            <summary>
              {left.name} ↔ {right.name}
            </summary>
            <ul className="organize-list">
              {[left, right].map((doc) => (
                <li key={JSON.stringify(doc)}>
                  <code>{doc.name}</code> · {doc.file}:{doc.line}:{doc.column} ·{' '}
                  {t('Template references')} · {doc.uses}
                </li>
              ))}
              {identicalBody && <li>{t('Identical function bodies')}</li>}
              {!!sharedStyles.length && (
                <li>
                  {t('Shared styles')} · {sharedStyles.join(', ')}
                </li>
              )}
              {!!commonProps.length && (
                <li>
                  {t('Common props')} · {commonProps.join(', ')}
                </li>
              )}
              {partialApi && <li>{t('Partial API')}</li>}
              {propDifferences.map((d) => (
                <li key={'prop-' + d.name}>
                  {t('Prop differences')} · <code>{d.name}</code> · {prop(d.left)} ↔ {prop(d.right)}
                </li>
              ))}
              {styleDifferences.map((d) => (
                <li key={'style-' + d.name}>
                  {t('Style differences')} · <code>{d.name}</code> · {style(d.left)} ↔{' '}
                  {style(d.right)}
                </li>
              ))}
            </ul>
            {identicalBody &&
              left.file !== right.file &&
              !catalog.limited &&
              !catalog.skipped &&
              [left, right].every((item) =>
                catalog.components.some(
                  (doc) => doc.file === item.file && doc.name === item.name && doc.exportName,
                ),
              ) && (
                <Consolidate
                  {...review}
                  file={left.file}
                  left={left.name}
                  right={right.name}
                  rightFile={right.file}
                />
              )}
            {(identicalBody || styleDifferences.length > 0) &&
              left.file === right.file &&
              left.uses > 0 &&
              right.uses > 0 &&
              !catalog.limited &&
              !catalog.skipped &&
              !catalog.components.some(
                (d) =>
                  d.file === left.file && [left.name, right.name].includes(d.name) && d.exportName,
              ) && (
                <Consolidate
                  {...review}
                  file={left.file}
                  left={left.name}
                  right={right.name}
                  axis={
                    identicalBody
                      ? undefined
                      : suggestVariantAxis({ left, right, styleDifferences })
                  }
                />
              )}
          </details>
        ),
      )}
    </details>
  );
}

function Consolidate({
  config,
  snapshot,
  pending,
  done,
  file,
  left,
  right,
  rightFile,
  axis,
  grid,
}: ReviewProps & {
  file: string;
  left: string;
  right: string;
  rightFile?: string;
  axis?: VariantAxis;
  grid?: Omit<MultiAxisConsolidation, 'name'>;
}) {
  const t = useMessages();
  const [axes, setAxes] = useState<VariantAxis[]>(() => grid?.axes ?? (axis ? [axis] : []));
  const variant = axes.length > 0;
  const [name, setName] = useState('');
  const [preview, setPreview] = useState<{
    review: string;
    files: SourcePreviewFile[];
    replacements: number;
  }>();
  const [error, setError] = useState('');
  async function submit() {
    pending(true);
    setError('');
    try {
      const response = await fetch(config.annotationsUrl!, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: grid
            ? 'consolidate-grid'
            : rightFile
              ? 'consolidate-exports'
              : 'consolidate-components',
          snapshot,
          selection: grid
            ? { file, name, members: grid.members, axes }
            : rightFile
              ? { file, left, right, rightFile }
              : { file, left, right, name, variant: variant || undefined, axis: axes[0] },
          review: preview?.review,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error);
      if (data.applied) done();
      else setPreview(data);
    } catch (e) {
      setPreview(undefined);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      pending(false);
    }
  }
  return (
    <>
      {rightFile ? (
        <p>{t('Keep {0} and forward exports from {1}.', file, rightFile)}</p>
      ) : (
        <label>
          {t(variant ? 'Variant component name' : 'Shared component name')}
          <input
            value={name}
            maxLength={128}
            onChange={(e) => {
              setName(e.target.value);
              setPreview(undefined);
              setError('');
            }}
          />
        </label>
      )}
      {axes.map(({ prop, values }, i) => {
        const edit = (value: string, index?: number) => {
          const next: VariantAxis = { prop, values: [values[0], values[1]] };
          if (index === undefined) next.prop = value;
          else next.values[index] = value;
          setAxes(axes.map((current, k) => (i === k ? next : current)));
          setPreview(undefined);
          setError('');
        };
        return (
          <fieldset key={i}>
            <label>
              {t('Axis {0}', i + 1)}
              <input value={prop} maxLength={64} onChange={(e) => edit(e.target.value)} />
            </label>
            {values.map((value, j) => (
              <label key={j}>
                {grid ? t('Value {0}', j + 1) : j ? right : left}
                <input
                  aria-label={t('Axis {0} value {1}', i + 1, j + 1)}
                  value={value}
                  maxLength={64}
                  onChange={(e) => edit(e.target.value, j)}
                />
              </label>
            ))}
          </fieldset>
        );
      })}
      {grid && (
        <ul className="organize-list">
          {grid.members.map((member, i) => (
            <li key={member}>
              <code>
                {member} →{' '}
                {axes
                  .map((a, k) => a.prop + '="' + a.values[k ? i % 2 : Math.floor(i / 2)] + '"')
                  .join(' ')}
              </code>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert">{t(error)}</p>}
      {preview && (
        <>
          <p>
            {rightFile
              ? t('Updated imports · {0}', preview.replacements)
              : t('Replace {0} elements with {1}', preview.replacements, name)}
          </p>
          <p>{t('Check state and effects before sharing one component type.')}</p>
          <SourceDiff files={preview.files} />
        </>
      )}
      <div className="organize-actions">
        <button
          type="button"
          disabled={
            axes.some(
              (a) => !a.prop || !a.values[0] || !a.values[1] || a.values[0] === a.values[1],
            ) ||
            (axes.length === 2 && axes[0].prop === axes[1].prop) ||
            (!rightFile && (!/^[A-Z][a-zA-Z0-9]*$/.test(name) || name === left || name === right))
          }
          onClick={() => void submit()}
        >
          {t(preview ? 'Apply consolidation' : 'Review consolidation diff')}
        </button>
        {preview && (
          <button type="button" onClick={() => setPreview(undefined)}>
            {t('Cancel')}
          </button>
        )}
      </div>
    </>
  );
}
