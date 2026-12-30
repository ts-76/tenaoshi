import { useState } from 'react';
import {
  compareBrands,
  type BrandSet,
  type DraftToken,
  type TokenPolicy,
} from '@tenaoshi/token-discovery';
import { useMessages } from './language.js';

const labels = {
  brand: 'Brand',
  policy: 'Governance rules',
  level: 'Token level',
  light: 'Light',
  dark: 'Dark',
  override: 'Dark override',
  merge: 'Merged values',
};

export function BrandComparison({
  rows,
  brands,
  policy,
}: {
  rows: DraftToken[];
  brands: BrandSet | null;
  policy: TokenPolicy | null;
}) {
  const t = useMessages();
  const [pair, select] = useState<string[]>([]);
  const [filter, setFilter] = useState('all');
  if (!brands?.others.length) return null;
  const names = [brands.active, ...brands.others.map((row) => row.name)];
  const from = names.includes(pair[0]) ? pair[0] : brands.active;
  const to =
    names.includes(pair[1]) && pair[1] !== from ? pair[1] : names.find((name) => name !== from)!;
  const options = names.map((name) => (
    <option key={name} value={name}>
      {name}
    </option>
  ));
  function report() {
    let result: ReturnType<typeof compareBrands>;
    try {
      result = compareBrands({ tokens: rows, policy, brands }, from, to);
    } catch (error) {
      return <p role="alert">{t(error instanceof Error ? error.message : 'Invalid file')}</p>;
    }
    const { summary, tokens, policy: rules } = result;
    const visible = tokens.filter(
      (row) =>
        filter === 'all' ||
        (filter === 'missing' ? row.status !== 'changed' : row.status === 'changed'),
    );
    return (
      <>
        <p role="status">
          {t('Matching tokens · {0}', summary.identical)} ·{' '}
          {t('Different tokens · {0}', summary.changed)}
          <br />
          {t('Only in {0}', from)} · {summary.onlyBase} / {t('Only in {0}', to)} ·{' '}
          {summary.onlyComparison}
        </p>
        <label>
          {t('Brand differences')}
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">{t('All differences')}</option>
            <option value="missing">{t('Missing tokens')}</option>
            <option value="changed">{t('Different values and references')}</option>
          </select>
        </label>
        <div className="organize-list">
          {rules && filter === 'all' && (
            <details>
              <summary>{t('Governance rules')}</summary>
              <strong>{from}</strong>
              <code>{rules.before ?? '∅'}</code>
              <strong>{to}</strong>
              <code>{rules.after ?? '∅'}</code>
            </details>
          )}
          {!visible.length && !(rules && filter === 'all') && <p>{t('No matching differences')}</p>}
          {visible.map(({ name, status, fields }) => (
            <div key={name}>
              <strong>
                <code>{name}</code>
                {status !== 'changed' &&
                  ' · ' + t('Only in {0}', status === 'onlyBase' ? from : to)}
              </strong>
              {fields.map(({ field, before, after }) => (
                <div key={field}>
                  {t(labels[field])} · <code>{before ?? '∅'}</code> → <code>{after ?? '∅'}</code>
                </div>
              ))}
            </div>
          ))}
        </div>
      </>
    );
  }
  return (
    <details className="brand-comparison">
      <summary>{t('Compare brands')}</summary>
      <div className="organize-tools">
        <label>
          {t('Base brand')}
          <select
            aria-label={t('Base brand')}
            value={from}
            onChange={(e) => select([e.target.value, e.target.value === to ? from : to])}
          >
            {options}
          </select>
        </label>
        <label>
          {t('Comparison brand')}
          <select
            aria-label={t('Comparison brand')}
            value={to}
            onChange={(e) => select([e.target.value === from ? to : from, e.target.value])}
          >
            {options}
          </select>
        </label>
      </div>
      {report()}
    </details>
  );
}
