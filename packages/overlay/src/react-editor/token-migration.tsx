import { CoverageBar } from './token-audit.js';
import { useEffect, useState } from 'react';
import {
  tokenSuitsProperty,
  type Coverage,
  type MigrationPatch,
  type planTokenMigration,
} from '@tenaoshi/design-system';
import type { SourcePreviewFile } from '@tenaoshi/core';
import { Button } from '@astryxdesign/core/Button';
import type { EditorConfig } from '../editor-html.js';
import type { ImpactContext } from './page-impact.js';
import { CssComparison } from './css-comparison.js';
import { SourceDiff } from './staged-controls.js';
import { detailError, useMessages } from './language.js';

type Scan = Omit<ReturnType<typeof planTokenMigration>, 'preview'> & { snapshot: string };
function Exclusions({ counts }: { counts: Scan['excluded'] }) {
  const t = useMessages();
  const reasons = [
    [counts.context, t('Unsupported rule or selector')],
    [counts.dynamic, t('Dynamic or compound value')],
    [counts.duplicate, t('Duplicate declaration')],
    [counts.unmatched, t('No compatible saved token')],
    [counts.modules, t('CSS Modules files')],
  ] as const;
  if (!reasons.some(([count]) => count)) return null;
  return (
    <details className="migration-exclusions">
      <summary>{t('Why some styles were skipped')}</summary>
      <ul>
        {reasons
          .filter(([count]) => count)
          .map(([count, label]) => (
            <li key={label}>
              {label} · {count}
            </li>
          ))}
      </ul>
    </details>
  );
}

function CompareTargets({ rows }: { rows: Scan['targets'] }) {
  const t = useMessages();
  const levels = { primitive: t('Primitive'), semantic: t('Semantic'), component: t('Component') };
  const cell = (value: Scan['targets'][number]['light']) =>
    value?.ref ? value.ref + ' → ' + value.value : (value?.value ?? '–');
  return (
    <details className="migration-targets">
      <summary>{t('Compare {0} targets', rows.length)}</summary>
      <table>
        <thead>
          <tr>
            <th>{t('Token')}</th>
            <th>{t('Light')}</th>
            <th>{t('Dark')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.name}>
              <th scope="row">
                {row.name}
                <br />
                <small>{levels[row.level]}</small>
              </th>
              <td>{cell(row.light)}</td>
              <td>{cell(row.dark)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
type Review = {
  coverage: { before: Coverage; after: Coverage };
  review: string;
  files: SourcePreviewFile[];
  patch: MigrationPatch;
};
async function post(config: EditorConfig, body: object, signal?: AbortSignal) {
  const response = await fetch(config.annotationsUrl!, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Token migration failed.');
  return result;
}
/** Replaces literals with saved tokens, or with existing `variables` that need no draft. */
export function LiteralMigration({
  config,
  revision,
  variables,
  context,
  disabled,
  pending,
  done,
}: {
  config: EditorConfig;
  revision: string;
  variables?: string[];
  context: ImpactContext;
  disabled: boolean;
  pending: (busy: boolean) => void;
  done: () => void;
}) {
  const t = useMessages();
  const [scan, setScan] = useState<Scan>();
  const [destination, setDestination] = useState('');
  const [selection, setSelection] = useState(new Map<number, number>());
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    post(config, { action: 'scan-token-migration', revision, variables }, controller.signal)
      .then((result: Scan) => {
        if (controller.signal.aborted) return;
        setScan(result);
        if (!variables) return;
        // The values are identical, so only uses with a different purpose need a decision.
        const categories = new Map(result.targets.map((row) => [row.name, row.category]));
        const suited = result.sites.flatMap(({ options, property }, i) =>
          options.length === 1 &&
          tokenSuitsProperty(options[0], categories.get(options[0])!, property)
            ? [[i, 0] as [number, number]]
            : [],
        );
        setSelection(new Map(suited));
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      });
    return () => controller.abort();
  }, [config, revision, variables]);
  if (!scan) return <p role="status">{error ? detailError(error) : t('Scanning CSS…')}</p>;
  const exclusions = <Exclusions counts={scan.excluded} />;
  if (!scan.sites.length || !scan.destinations.length)
    return (
      <>
        <p>
          {!scan.sites.length
            ? t('No matching CSS literals. Check token names and existing definitions.')
            : t('Choose a CSS destination for new definitions.')}
        </p>
        {exclusions}
      </>
    );
  const targets = new Map(scan.targets.map((row) => [row.name, row]));
  const first = scan.sites[selection.keys().next().value ?? 0].file;
  const groups = new Map<string, number[]>();
  scan.sites.forEach(({ file }, i) => {
    const list = groups.get(file) ?? [];
    list.push(i);
    groups.set(file, list);
  });
  const body = {
    action: 'migrate-draft',
    revision,
    variables,
    snapshot: scan.snapshot,
    destination: destination || (scan.destinations.includes(first) ? first : scan.destinations[0]),
    choices: [...selection],
  };
  function select(indices: number[], option: number) {
    const next = new Map(selection);
    for (const i of indices) {
      if (option < 0) next.delete(i);
      else next.set(i, option);
    }
    setSelection(next);
    setReview(undefined);
    setError('');
  }
  async function submit() {
    pending(true);
    setError('');
    try {
      const result = await post(config, { ...body, review: review?.review });
      if (review) done();
      else setReview(result);
    } catch (reason) {
      setReview(undefined);
      setError(String(reason));
    } finally {
      pending(false);
    }
  }
  return (
    <div className="token-migration">
      {variables ? (
        <p>
          {t(
            'Uses that suit the variable are selected. The value stays the same, and the original remains as a fallback.',
          )}
        </p>
      ) : (
        <>
          <label>
            {t('New definitions in')}
            <select
              disabled={disabled}
              value={body.destination}
              onChange={(e) => {
                setDestination(e.target.value);
                setReview(undefined);
                setError('');
              }}
            >
              {scan.destinations.map((file) => (
                <option key={file}>{file}</option>
              ))}
            </select>
          </label>
          <p>{t('Choose a shared stylesheet. Original values remain as fallbacks.')}</p>
        </>
      )}
      {!variables && exclusions}
      {[...groups].map(([file, indices]) => {
        const single = indices.filter((i) => scan.sites[i].options.length === 1);
        return (
          <fieldset key={file} disabled={disabled}>
            <legend>
              <label>
                <input
                  type="checkbox"
                  disabled={!single.length}
                  checked={!!single.length && single.every((i) => selection.has(i))}
                  onChange={(e) => select(single, e.target.checked ? 0 : -1)}
                />
                {file} · {indices.filter((i) => selection.has(i)).length}/{indices.length}
              </label>
            </legend>
            {single.length !== indices.length && (
              <p>{t('Choose individually · {0}', indices.length - single.length)}</p>
            )}
            {indices.map((i) => {
              const site = scan.sites[i];
              return (
                <div key={i}>
                  <label>
                    <span>
                      {site.line} · {site.selector} · {site.property}: {site.before}
                    </span>
                    <select
                      value={selection.get(i) ?? -1}
                      onChange={(e) => select([i], Number(e.target.value))}
                    >
                      <option value={-1}>{t('Keep original')}</option>
                      {site.options.map((name, j) => (
                        <option value={j} key={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {site.options.length > 1 && (
                    <CompareTargets rows={site.options.map((name) => targets.get(name)!)} />
                  )}
                </div>
              );
            })}
          </fieldset>
        );
      })}
      {error && <p role="alert">{detailError(error)}</p>}
      {review && (
        <>
          {!variables && (
            <>
              <h3>{t('Projected token coverage')}</h3>
              <CoverageBar label={t('Before')} data={review.coverage.before} />
              <CoverageBar label={t('After')} data={review.coverage.after} />
            </>
          )}
          <SourceDiff files={review.files} />
          {review.patch.replacements.some((r) => r.contextual) ? (
            <p>{t('Review nested or conditional styles in the source diff.')}</p>
          ) : review.patch.replacements.every((r) => /\.css$/i.test(r.file)) ? (
            <CssComparison
              migration={review.patch}
              revision={0}
              path={context.path}
              previewUrl={context.editor.previewUrl}
              previewSuffix={context.editor.getSnapshot().previewSuffix ?? ''}
              verify={async (signal) => (await post(config, body, signal)).review === review.review}
            />
          ) : (
            <p>{t('CSS comparison requires CSS-only changes.')}</p>
          )}
        </>
      )}
      <div className="migration-submit">
        <p>{t('Replace {0} declarations · Undo as one change', selection.size)}</p>
        <Button
          size="sm"
          label={t(review ? 'Apply changes' : 'Review changes')}
          isDisabled={disabled || !selection.size}
          onClick={() => void submit()}
        />
      </div>
    </div>
  );
}

type Props = Parameters<typeof LiteralMigration>[0];
export function TokenMigration(props: Props) {
  const t = useMessages();
  const [mode, setMode] = useState('literal');
  return (
    <>
      <label>
        {t('Migration type')}
        <select
          aria-label={t('Migration type')}
          disabled={props.disabled}
          value={mode}
          onChange={(e) => setMode(e.target.value)}
        >
          <option value="literal">{t('CSS literals')}</option>
          <option value="variable">{t('Variable references')}</option>
          <option value="prop">{t('Component props and variants')}</option>
        </select>
      </label>
      {mode === 'literal' ? (
        <LiteralMigration {...props} />
      ) : (
        <ReferenceMigration key={mode + props.revision} {...props} variable={mode === 'variable'} />
      )}
    </>
  );
}

type Options = {
  snapshot: string;
  variables: string[];
  components: { file: string; component: string }[];
};
function ReferenceMigration({
  config,
  revision,
  disabled,
  pending,
  done,
  variable,
}: Props & { variable: boolean }) {
  const t = useMessages();
  const [options, setOptions] = useState<Options>();
  const [index, setIndex] = useState(0);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [jsx, setJsx] = useState(true);
  const [oldValue, setOld] = useState('');
  const [newValue, setNew] = useState('');
  const [review, setReview] = useState<{
    review: string;
    count: number;
    files: SourcePreviewFile[];
  }>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    post(config, { action: 'reference-options', revision }, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setOptions(result);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      });
    return () => controller.abort();
  }, [config, revision]);
  if (!options) return <p role="status">{error ? detailError(error) : t('Reading source…')}</p>;
  const target = options.components[index];
  if (!variable && !target) return <p>{t('No exported JSX components found.')}</p>;
  const variant = oldValue && newValue && oldValue !== newValue;
  const ready =
    from &&
    (variable
      ? to && from !== to
      : ((to && to !== from) || variant) && (!(oldValue || newValue) || variant));
  const selection = variable
    ? { kind: 'variable', from, to, jsx }
    : { kind: 'prop', ...target, from, to, variant: variant ? [oldValue, newValue] : undefined };
  const body = { action: 'migrate-references', revision, snapshot: options.snapshot, selection };
  async function submit() {
    pending(true);
    setError('');
    try {
      const result = await post(config, { ...body, review: review?.review });
      if (review) done();
      else setReview(result);
    } catch (e) {
      setReview(undefined);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      pending(false);
    }
  }
  return (
    <div className="token-migration">
      <fieldset
        disabled={disabled}
        onChange={() => {
          setReview(undefined);
          setError('');
        }}
      >
        {variable ? (
          <>
            <label>
              {t('Old CSS variable')}
              <input
                maxLength={80}
                placeholder="--old"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
            <label>
              {t('Saved replacement')}
              <select value={to} onChange={(e) => setTo(e.target.value)}>
                <option value="">{t('Choose a saved token.')}</option>
                {options.variables.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label>
              <input type="checkbox" checked={jsx} onChange={(e) => setJsx(e.target.checked)} />
              {t('Include JSX and TSX inline styles')}
            </label>
            <small>
              {t('Load the new CSS variables before applying. Definitions stay unchanged.')}
            </small>
          </>
        ) : (
          <>
            <label>
              {t('Public component')}
              <select
                value={index}
                onChange={(e) => {
                  setIndex(Number(e.target.value));
                  setFrom('');
                  setTo('');
                  setOld('');
                  setNew('');
                }}
              >
                {options.components.map(({ component, file }, i) => (
                  <option key={i} value={i}>
                    {component} · {file}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('Current prop')}
              <input
                maxLength={128}
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                placeholder="tone"
              />
            </label>
            <label>
              {t('New prop')}
              <input
                maxLength={128}
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder={from || 'intent'}
              />
            </label>
            <label>
              {t('Current variant')}
              <input
                maxLength={128}
                value={oldValue}
                onChange={(e) => setOld(e.target.value)}
                placeholder="danger"
              />
            </label>
            <label>
              {t('New variant')}
              <input
                maxLength={128}
                value={newValue}
                onChange={(e) => setNew(e.target.value)}
                placeholder="critical"
              />
            </label>
            <small>
              {t(
                'Only usage sites change. Check the destination props and variants before applying.',
              )}
            </small>
          </>
        )}
      </fieldset>
      {error && <p role="alert">{detailError(error)}</p>}
      {review && (
        <>
          <p>{t('Reference edits · {0} · Undo as one change', review.count)}</p>
          <SourceDiff files={review.files} />
        </>
      )}
      <Button
        size="sm"
        label={t(review ? 'Apply reference edits' : 'Review reference edits')}
        isDisabled={disabled || !ready}
        onClick={() => void submit()}
      />
    </div>
  );
}
