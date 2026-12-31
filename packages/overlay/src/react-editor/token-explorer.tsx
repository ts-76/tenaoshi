import { useState } from 'react';
import {
  contrastRatio,
  type ScaleEntry,
  type ScaleKind,
  type DraftToken,
} from '@tenaoshi/token-discovery';
import { useMessages } from './language.js';
import './token-explorer.css';

function Specimen({ entry }: { entry: ScaleEntry }) {
  const { category, value } = entry;
  if (category === 'color')
    return (
      <div className="explorer-sample explorer-color">
        <span style={{ backgroundColor: value }} />
      </div>
    );
  if (category === 'spacing' || category === 'radius')
    return (
      <div className="explorer-sample">
        <span
          className={category === 'spacing' ? 'explorer-space' : 'explorer-radius'}
          style={category === 'spacing' ? { width: value } : { borderRadius: value }}
        />
      </div>
    );
  const [size, weight, height] = category === 'typography' ? value.split(' / ') : [];
  return (
    <div className="explorer-sample">
      <span
        style={{
          fontSize: category === 'font-size' ? value : size,
          fontWeight: category === 'font-weight' ? value : weight,
          lineHeight: category === 'line-height' ? value : height,
        }}
      >
        Aa 123
      </span>
    </div>
  );
}

type Item = { key: string; name: string; entry: ScaleEntry; owner?: DraftToken };
const batch = 48;

export function TokenExplorer({
  entries,
  rows,
  categories,
  resolve,
  add,
  open,
}: {
  entries: ScaleEntry[];
  rows: DraftToken[];
  categories: Record<ScaleKind, string>;
  resolve: (row: DraftToken, dark: boolean) => ScaleEntry | undefined;
  add: (entry: ScaleEntry) => void;
  open: (id: string) => void;
}) {
  const t = useMessages();
  const [source, setSource] = useState('scales');
  const [category, setCategory] = useState('');
  const [query, setQuery] = useState('');
  const [keys, setKeys] = useState<string[]>([]);
  const [limit, setLimit] = useState(batch);
  const owners = new Map<string, DraftToken>();
  for (const row of rows) {
    if (row.level !== 'primitive') continue;
    for (const key of [row.light, ...(row.merge ?? [])]) owners.set(key, row);
  }
  const items: Item[] =
    source === 'scales'
      ? entries.map((entry) => ({
          key: entry.key,
          name: entry.suggested,
          entry,
          owner: owners.get(entry.key),
        }))
      : rows.flatMap((owner) => {
          const entry = resolve(owner, source === 'dark');
          return entry ? [{ key: owner.id, name: owner.name, entry, owner }] : [];
        });
  const needle = query.trim().toLowerCase();
  const filtered = items.filter(
    ({ name, entry, owner }) =>
      (!category || entry.category === category) &&
      [name, owner?.name, entry.value, ...entry.existing].some((v) =>
        v?.toLowerCase().includes(needle),
      ),
  );
  const compared = items.filter((item) => keys.includes(item.key));
  const colors = compared.filter(
    ({ entry }) => entry.category === 'color' && /^#[a-f0-9]{6}$/i.test(entry.value),
  );
  return (
    <section className="token-explorer">
      <div className="organize-tools">
        <select
          aria-label={t('Explorer source')}
          value={source}
          onChange={(event) => {
            setSource(event.target.value);
            setLimit(batch);
            setKeys([]);
          }}
        >
          <option value="scales">{t('Scales')}</option>
          <option value="light">{t('Draft · Light')}</option>
          <option value="dark">{t('Draft · Dark')}</option>
        </select>
        <select
          aria-label={t('Token category')}
          value={category}
          onChange={(event) => {
            setCategory(event.target.value);
            setLimit(batch);
          }}
        >
          <option value="">{t('All categories')}</option>
          {Object.entries(categories).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <input
          type="search"
          aria-label={t('Filter tokens')}
          placeholder={t('Filter tokens')}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(batch);
          }}
        />
      </div>
      {compared.length > 0 && (
        <div className="token-explorer-comparison">
          {compared.map(({ key, name, entry }) => (
            <div key={key}>
              <Specimen entry={entry} />
              <code>{name}</code> · {entry.value}
            </div>
          ))}
          <div className="organize-actions">
            {colors.length === 2 && (
              <strong>
                {t('Contrast')} ·{' '}
                {contrastRatio(colors[0].entry.value, colors[1].entry.value).toFixed(2)}:1
              </strong>
            )}
            <button type="button" onClick={() => setKeys([])}>
              {t('Clear comparison')}
            </button>
          </div>
        </div>
      )}
      {!filtered.length && <p>{t('No matching styles.')}</p>}
      {rows.length >= 200 && source === 'scales' && <p>{t('Token limit reached')}</p>}
      <div className="token-explorer-grid">
        {filtered.slice(0, limit).map(({ name, key, entry, owner }) => {
          const checked = keys.includes(key);
          return (
            <article key={key} className="token-explorer-card">
              <Specimen entry={entry} />
              <label>
                <input
                  type="checkbox"
                  aria-label={t('Compare {0}', name)}
                  checked={checked}
                  disabled={!checked && compared.length >= 2}
                  onChange={() =>
                    setKeys(
                      checked
                        ? compared.filter((item) => item.key !== key).map((item) => item.key)
                        : [...keys, key],
                    )
                  }
                />
                <code>{name}</code>
              </label>
              <strong>{entry.value}</strong>
              <small>
                {categories[entry.category]} · {t('{0} occurrences', entry.count)}
              </small>
              {owner && owner.name !== name && <small>→ {owner.name}</small>}
              <button
                type="button"
                disabled={!owner && rows.length >= 200}
                onClick={() => (owner ? open(owner.id) : add(entry))}
              >
                {t(owner ? 'Edit token' : 'Add primitive')}
              </button>
            </article>
          );
        })}
      </div>
      {filtered.length > limit && (
        <button type="button" onClick={() => setLimit(limit + batch)}>
          {t('Show more ({0} remaining)', filtered.length - limit)}
        </button>
      )}
    </section>
  );
}
