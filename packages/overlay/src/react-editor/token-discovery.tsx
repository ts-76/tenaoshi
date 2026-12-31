import { useId, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import type {
  Occurrence,
  TokenCategory,
  TriageAction,
  TriagedCandidate,
} from '@tenaoshi/design-system';
import { useMessages } from './language.js';

export type Discovery = {
  candidates: TriagedCandidate[];
  limited: boolean;
  skipped: number;
  revision: string;
  draft: number;
};
export type TokenAddition = {
  key: string;
  name: string;
  target?: { key: string; name: string };
};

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

const groups: { action: TriageAction; title: string; detail: string }[] = [
  {
    action: 'reuse',
    title: 'Use an existing variable',
    detail: 'A variable already holds the same value.',
  },
  {
    action: 'create',
    title: 'Create a token',
    detail: 'Used in several places without a matching variable. Check the names before adding.',
  },
  {
    action: 'merge',
    title: 'Align with a nearby value',
    detail:
      'Slightly different from another value. Select those without an intentional difference.',
  },
  {
    action: 'decide',
    title: 'Decide whether to keep',
    detail: 'The source alone does not show whether to keep these values.',
  },
  {
    action: 'ignore',
    title: 'No action needed',
    detail: 'A token would add little for these values.',
  },
];
const validName = /^--[A-Za-z_][\w-]{0,61}$/;

function Reason({ item }: { item: TriagedCandidate }) {
  const t = useMessages();
  if (item.action !== item.recommended) return <small>{t('Changed by you')}</small>;
  const variable = item.variable ?? item.definitions[0]?.property ?? '';
  const text = {
    variable:
      item.suited < item.sites.length
        ? t(
            '{0} of {1} uses are selected. Others serve another purpose or need manual editing.',
            item.suited,
            item.sites.length,
          )
        : '',
    repeated: '',
    near: '',
    purpose: t('{0} has the same value but may serve another purpose.', variable),
    compound: t(
      'Combined values such as “{0}” need manual editing. Variable: {1}',
      item.sites[0]?.value ?? '',
      variable,
    ),
    scope: t('{0} has the same value but cannot be applied automatically.', variable),
    scale: t(
      'Close to sizes already in use: {0}',
      (item.steps ?? [])
        .map((s) => s.value + (s.variable ? ' ' + s.variable : ' × ' + s.count))
        .join(', '),
    ),
    relative: t('The size depends on where it is used.'),
    utility: t('Already managed by Tailwind.'),
    zero: t('Only removes a value.'),
    shape: t('Draws a circle or pill.'),
    local: t('Used by one selector only.'),
    coincidence: t('Only the number matches {0}.', variable),
  }[item.reason];
  return text ? <small>{text}</small> : null;
}

function DiscoveryRow({
  item,
  label,
  name,
  targetName,
  rename,
  checked,
  check,
  choose,
  disabled,
}: {
  item: TriagedCandidate;
  label: string;
  name: string;
  targetName?: string;
  rename: (name: string) => void;
  checked: boolean;
  check: (checked: boolean) => void;
  choose: (action: TriageAction) => void;
  disabled: boolean;
}) {
  const t = useMessages();
  const [open, setOpen] = useState(false);
  const id = useId();
  const value = item.utility ? 'Tailwind · ' + item.value.slice(2) : item.value;
  const selectable = item.action === 'create' || item.action === 'merge';
  const actions: Record<TriageAction, string> = {
    reuse: t('Use variable'),
    create: t('Create token'),
    merge: t('Align to {0}', item.target?.value ?? ''),
    decide: t('Decide later'),
    ignore: t('No action'),
  };
  return (
    <div className="discovery-item">
      <div className="discovery-row">
        <label className="discovery-value">
          {selectable && (
            <input
              type="checkbox"
              checked={checked}
              disabled={disabled || item.drafted}
              onChange={(e) => check(e.target.checked)}
            />
          )}
          {item.category === 'color' && !item.utility && (
            <span className="token-swatch" style={{ backgroundColor: item.value }} />
          )}
          <span>
            <strong>{value}</strong>
            <small>{label}</small>
          </span>
        </label>
        <div className="discovery-result">
          {item.drafted ? (
            <span>{item.action === 'merge' ? '→ ' + item.target!.value : item.name}</span>
          ) : item.action === 'create' ? (
            <input
              aria-label={t('Token name') + ' · ' + value}
              aria-invalid={checked && !validName.test(name)}
              value={name}
              maxLength={64}
              spellCheck={false}
              disabled={disabled}
              onChange={(e) => rename(e.target.value)}
            />
          ) : item.action === 'merge' ? (
            <span>
              → {item.target!.value} · {targetName}
            </span>
          ) : item.action === 'reuse' ? (
            <span>var({item.variable})</span>
          ) : null}
          {item.drafted ? <small>{t('In draft')}</small> : <Reason item={item} />}
        </div>
        <button
          type="button"
          className="discovery-uses"
          aria-expanded={open}
          aria-controls={id}
          aria-label={value + ' · ' + t('Source locations')}
          onClick={() => setOpen(!open)}
        >
          {t('{0} uses', item.sites.length)}
        </button>
        <select
          aria-label={t('Next step') + ' · ' + value}
          value={item.action}
          disabled={disabled || item.drafted || item.actions.length < 2}
          onChange={(e) => choose(e.target.value as TriageAction)}
        >
          {item.actions.map((action) => (
            <option key={action} value={action}>
              {actions[action]}
            </option>
          ))}
        </select>
      </div>
      <div id={id} className="discovery-locations" hidden={!open}>
        {open && item.definitions.length > 0 && (
          <>
            <h4>{item.utility ? t('Theme definitions') : t('Same value · check scope')}</h4>
            <Locations sites={item.definitions} />
          </>
        )}
        {open && (
          <>
            <h4>{t('Source locations')}</h4>
            <Locations sites={item.sites} />
          </>
        )}
      </div>
    </div>
  );
}

export function DiscoveryList({
  discovery,
  disabled,
  choose,
  add,
  reuse,
  open,
}: {
  discovery: Discovery;
  disabled: boolean;
  choose: (key: string, action: TriageAction) => void;
  add: (additions: TokenAddition[]) => void;
  reuse: (variables: string[]) => void;
  open: (page: 'organize' | 'Migrate') => void;
}) {
  const t = useMessages();
  const { candidates } = discovery;
  const [category, setCategory] = useState('');
  const [query, setQuery] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  // New tokens start selected. Changing how something looks is always opt-in.
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = useState<Partial<Record<TriageAction, boolean>>>({
    reuse: true,
    create: true,
    merge: true,
  });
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
  const filtered = candidates.filter(
    (item) =>
      (!category || item.category === category) &&
      (!term ||
        item.value.toLowerCase().includes(term) ||
        item.sites.some(matches) ||
        item.definitions.some(matches)),
  );
  const nameOf = (item: TriagedCandidate) => names[item.key] ?? item.name;
  // A choice made for one action does not carry over to another.
  const checkKey = (item: TriagedCandidate) => item.action + ' ' + item.key;
  const checked = (item: TriagedCandidate) =>
    !item.drafted && (checks[checkKey(item)] ?? item.action === 'create');
  if (!candidates.length) return <p>{t('No token candidates found.')}</p>;

  function addition(item: TriagedCandidate): TokenAddition {
    if (item.action !== 'merge') return { key: item.key, name: nameOf(item) };
    const target = item.target!;
    return {
      key: item.key,
      name: '',
      target: { key: target.key, name: names[target.key] ?? target.name },
    };
  }
  function next(action: TriageAction, items: TriagedCandidate[]) {
    if (action === 'reuse') {
      return (
        <Button
          size="sm"
          variant="primary"
          label={t('Review replacements')}
          isDisabled={disabled}
          onClick={() => reuse(items.map((item) => item.variable!))}
        />
      );
    }
    if (action !== 'create' && action !== 'merge') return null;
    const selected = items.filter(checked);
    const chosen = selected.map(nameOf);
    const invalid =
      action === 'create' &&
      (chosen.some((name) => !validName.test(name)) || new Set(chosen).size !== chosen.length);
    return (
      <>
        <Button
          size="sm"
          variant="primary"
          label={t('Add {0} to draft', selected.length)}
          isDisabled={disabled || invalid || !selected.length}
          onClick={() => add(selected.map(addition))}
        />
        <small role={invalid ? 'alert' : undefined}>
          {invalid
            ? t('Use a different name starting with -- for each token.')
            : t('Source files stay unchanged until you apply them in Migrate.')}
        </small>
      </>
    );
  }
  return (
    <div className="discovery">
      {discovery.draft > 0 && (
        <div className="discovery-next" role="status">
          <span>
            {t('Draft · {0} tokens. Next, review the replacements in Migrate.', discovery.draft)}
          </span>
          <Button
            size="sm"
            variant="secondary"
            label={t('Edit in Organize')}
            isDisabled={disabled}
            onClick={() => open('organize')}
          />
          <Button
            size="sm"
            variant="primary"
            label={t('Continue to Migrate')}
            isDisabled={disabled}
            onClick={() => open('Migrate')}
          />
        </div>
      )}
      <div className="discovery-filters">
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
      {groups.map(({ action, title, detail }) => {
        const items = filtered.filter((item) => item.action === action);
        if (!items.length) return null;
        const footer = next(action, items);
        return (
          <details
            key={action}
            className="discovery-group"
            data-action={action}
            open={!!term || !!expanded[action]}
          >
            <summary
              onClick={(e) => {
                e.preventDefault();
                if (!term) setExpanded({ ...expanded, [action]: !expanded[action] });
              }}
            >
              <span>
                <strong>{t(title)}</strong>
                <small>{t(detail)}</small>
              </span>
              <span>{t('{0} items', items.length)}</span>
            </summary>
            {items.map((item) => (
              <DiscoveryRow
                key={item.key}
                item={item}
                label={labels[item.category]}
                name={nameOf(item)}
                targetName={item.target && (names[item.target.key] ?? item.target.name)}
                rename={(name) => setNames({ ...names, [item.key]: name })}
                checked={checked(item)}
                check={(value) => setChecks({ ...checks, [checkKey(item)]: value })}
                choose={(value) => choose(item.key, value)}
                disabled={disabled}
              />
            ))}
            {footer && <div className="discovery-action">{footer}</div>}
          </details>
        );
      })}
    </div>
  );
}
