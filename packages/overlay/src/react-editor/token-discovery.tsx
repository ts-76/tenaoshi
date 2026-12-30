import { useState } from 'react';
import type { Candidate, Occurrence, TokenCategory } from '@tenaoshi/token-discovery';
import { useMessages } from './language.js';

export type Discovery = { candidates: Candidate[]; limited: boolean; skipped: number };

export function Locations({ sites }: { sites: Occurrence[] }) {
  return sites.map((site) => (
    <p key={JSON.stringify([site.file, site.line, site.column, site.property, site.value])}>
      <code>
        {site.selector} · {site.property}: {site.value}
      </code>
      <small>
        {site.file}:{site.line}:{site.column}
      </small>
    </p>
  ));
}

export function DiscoveryList({ candidates }: { candidates: Candidate[] }) {
  const t = useMessages();
  const [category, setCategory] = useState('');
  const [kind, setKind] = useState('');
  const [query, setQuery] = useState('');
  const labels: Record<TokenCategory, string> = {
    color: t('Colors'),
    spacing: t('Spacing'),
    radius: t('Corner radius'),
    'font-size': t('Font size'),
    'font-weight': t('Font weight'),
    'line-height': t('Line height'),
  };
  const term = query.trim().toLowerCase();
  const matches = (site: Occurrence) =>
    [site.file, site.selector, site.property, site.value].some((field) =>
      field.toLowerCase().includes(term),
    );
  const filtered = candidates.filter((item) => {
    if (category && item.category !== category) return false;
    const group = item.utility ? 'utility' : item.definitions.length ? 'matched' : 'new';
    if (kind && group !== kind) return false;
    return (
      !term ||
      item.value.toLowerCase().includes(term) ||
      item.sites.some(matches) ||
      item.definitions.some(matches)
    );
  });
  if (!candidates.length) return <p>{t('No token candidates found.')}</p>;
  return (
    <>
      <div className="discovery-filters">
        <select
          aria-label={t('Candidate type')}
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          <option value="">{t('All candidates')}</option>
          <option value="matched">{t('Matching variables')}</option>
          <option value="new">{t('Repeated literals')}</option>
          <option value="utility">Tailwind</option>
        </select>
        <select
          aria-label={t('Token category')}
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="">{t('All categories')}</option>
          {Object.entries(labels).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('Value, variable, selector or file')}
          aria-label={t('Value, variable, selector or file')}
        />
      </div>
      {!filtered.length && <p>{t('No matching candidates.')}</p>}
      {filtered.map(({ category, value, sites, definitions, utility }) => (
        <details className="discovery-item" key={category + ':' + value}>
          <summary>
            {category === 'color' && !utility && (
              <span className="token-swatch" style={{ backgroundColor: value }} />
            )}
            <strong>{utility ? 'Tailwind · ' + value.slice(2) : value}</strong>{' '}
            <span>{labels[category]}</span>
            <span>{t('{0} occurrences', sites.length)}</span>
            {definitions.length > 0 && (
              <small>
                {definitions[0].property}
                {definitions.length > 1 ? ' +' + (definitions.length - 1) : ''}
              </small>
            )}
          </summary>
          {definitions.length > 0 && (
            <>
              <h3>{utility ? t('Theme definitions') : t('Same value · check scope')}</h3>
              <Locations sites={definitions} />
            </>
          )}
          <h3>{t('Source locations')}</h3>
          <Locations sites={sites} />
        </details>
      ))}
    </>
  );
}
