import { Sparkles } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import {
  addTriagedTokens,
  countReplaceable,
  type DraftToken,
  type Occurrence,
  type TokenCategory,
  type TokenPlan,
  type TriageAction,
  type TriageAdvice,
  type TriagedCandidate,
} from '@tenaoshi/design-system';
import { detailError, useMessages } from './language.js';
import type { TokenPick } from './token-picks.js';

export type Discovery = {
  candidates: TriagedCandidate[];
  limited: boolean;
  skipped: number;
  plan: TokenPlan;
  /** The saved draft. */
  tokens: DraftToken[];
  revision: string;
  proposal: boolean;
  adviceAt: number | null;
  advice: TriageAdvice[];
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
const selectable = new Set<TriageAction>(['reuse', 'create', 'merge']);
const validName = /^--[A-Za-z_][\w-]{0,61}$/;

const duplicateName = 'Use unique CSS variable names.';
function draftProblem({ plan, tokens }: Discovery, additions: TokenAddition[]) {
  if (!additions.length) return;
  try {
    addTriagedTokens(plan, tokens, additions);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function Reason({ item, replaceable }: { item: TriagedCandidate; replaceable?: number }) {
  const t = useMessages();
  if ((item.action === 'create' || item.action === 'merge') && replaceable !== undefined) {
    if (!replaceable)
      return (
        <small>
          {t('No use can be replaced automatically. Save the draft and edit the source yourself.')}
        </small>
      );
    if (replaceable < item.sites.length)
      return (
        <small>
          {t(
            '{0} of {1} uses are selected. Others serve another purpose or need manual editing.',
            replaceable,
            item.sites.length,
          )}
        </small>
      );
  }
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

function useActionLabels() {
  const t = useMessages();
  return (action: TriageAction, item: TriagedCandidate) =>
    ({
      reuse: t('Use variable'),
      create: t('Create token'),
      merge: t('Align to {0}', item.target?.value ?? ''),
      decide: t('Decide later'),
      ignore: t('No action'),
    })[action];
}

function Advice({
  item,
  advice,
  disabled,
  resolve,
}: {
  item: TriagedCandidate;
  advice: TriageAdvice;
  disabled: boolean;
  resolve: (adopt: boolean) => void;
}) {
  const t = useMessages();
  const actionLabel = useActionLabels();
  return (
    <div className="discovery-advice">
      <Sparkles aria-hidden size={14} />
      <span>
        <strong>
          {actionLabel(advice.action, item)}
          {advice.name && ' · ' + advice.name}
        </strong>
        <small>{advice.reason}</small>
      </span>
      <button type="button" disabled={disabled} onClick={() => resolve(true)}>
        {t('Accept')}
      </button>
      <button type="button" disabled={disabled} onClick={() => resolve(false)}>
        {t('Dismiss')}
      </button>
    </div>
  );
}

function DiscoveryRow({
  advice,
  resolve,
  item,
  label,
  name,
  targetName,
  replaceable,
  usable,
  rename,
  checked,
  check,
  choose,
  disabled,
}: {
  advice?: TriageAdvice;
  resolve: (adopt: boolean) => void;
  item: TriagedCandidate;
  label: string;
  name: string;
  targetName?: string;
  replaceable?: number;
  /** Whether the name is valid and unused in the source. */
  usable: boolean;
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
  const actionLabel = useActionLabels();
  return (
    <div className="discovery-item">
      <div className="discovery-row">
        <label className="discovery-value">
          {selectable.has(item.action) && (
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
              aria-invalid={checked && !usable}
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
          {item.drafted ? (
            <small>{t('In draft')}</small>
          ) : (
            <Reason item={item} replaceable={replaceable} />
          )}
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
              {actionLabel(action, item)}
            </option>
          ))}
        </select>
      </div>
      {advice && <Advice item={item} advice={advice} disabled={disabled} resolve={resolve} />}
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

function GroupCheckbox({
  label,
  states,
  disabled,
  change,
}: {
  label: string;
  states: boolean[];
  disabled: boolean;
  change: (checked: boolean) => void;
}) {
  const all = states.every(Boolean);
  const some = states.some(Boolean);
  return (
    <input
      type="checkbox"
      aria-label={label}
      ref={(element) => {
        if (element) element.indeterminate = some && !all;
      }}
      checked={all}
      disabled={disabled}
      onChange={() => change(!all)}
    />
  );
}

export type TokenSelection = { additions: TokenAddition[]; reused: TokenPick[] };

export function DiscoveryList({
  discovery,
  disabled,
  choose,
  resolve,
  save,
  proceed,
  open,
}: {
  discovery: Discovery;
  disabled: boolean;
  choose: (keys: string[], action: TriageAction) => void;
  resolve: (keys: string[], adopt: boolean) => void;
  save: (selection: TokenSelection) => void;
  proceed: (selection: TokenSelection) => void;
  open: (page: 'organize' | 'Migrate') => void;
}) {
  const t = useMessages();
  const { candidates } = discovery;
  const [category, setCategory] = useState('');
  const [query, setQuery] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  // Changing how something looks is always opt-in, and so is a token that replaces nothing.
  // Other recommendations start selected.
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = useState<Partial<Record<TriageAction, boolean>>>({
    reuse: true,
    create: true,
    merge: true,
    decide: true,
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
  const advice = new Map(discovery.advice.map((row) => [row.key, row]));
  const nameOf = (item: TriagedCandidate) => names[item.key] ?? item.name;
  const reserved = new Set([
    ...(discovery.plan.reservedNames ?? []),
    ...discovery.tokens.map((token) => token.name),
  ]);
  const usable = (name: string) => validName.test(name) && !reserved.has(name);
  const targetNameOf = (item: TriagedCandidate) =>
    item.target && (names[item.target.key] ?? item.target.name);
  const replaceableNow = (item: TriagedCandidate) =>
    countReplaceable(item, item.action === 'merge' ? targetNameOf(item) : nameOf(item));
  // A choice made for one action does not carry over to another.
  const checkKey = (key: string, action: TriageAction) => action + ' ' + key;
  const available = (item: TriagedCandidate) => selectable.has(item.action) && !item.drafted;
  const checked = (item: TriagedCandidate) =>
    available(item) &&
    (checks[checkKey(item.key, item.action)] ??
      (item.action !== 'merge' && (item.action !== 'create' || countReplaceable(item) !== 0)));
  function check(items: TriagedCandidate[], value: boolean) {
    const next = { ...checks };
    for (const item of items) if (available(item)) next[checkKey(item.key, item.action)] = value;
    setChecks(next);
  }
  function settle(keys: string[], adopt: boolean) {
    if (adopt) {
      const next = { ...checks };
      const edited = { ...names };
      for (const key of keys) {
        const row = advice.get(key);
        if (!row) continue;
        // Accepting a suggestion also selects it.
        next[checkKey(key, row.action)] = true;
        if (row.name) delete edited[key];
      }
      setChecks(next);
      setNames(edited);
    }
    resolve(keys, adopt);
  }
  if (!candidates.length) return <p>{t('No token candidates found.')}</p>;

  const selected = candidates.filter(checked);
  const selection: TokenSelection = {
    additions: selected.flatMap((item): TokenAddition[] =>
      item.action === 'create'
        ? [{ key: item.key, name: nameOf(item) }]
        : item.action === 'merge'
          ? [
              {
                key: item.key,
                name: '',
                target: {
                  key: item.target!.key,
                  name: targetNameOf(item)!,
                },
              },
            ]
          : [],
    ),
    reused: selected.flatMap((item) =>
      item.action === 'reuse' ? [{ key: item.key, name: item.variable! }] : [],
    ),
  };
  // A merge can extend a variable or a saved token. Only a name for a new token must be unused.
  const added = selected.flatMap((item) => {
    if (item.action === 'create') return [nameOf(item)];
    const name = targetNameOf(item);
    return item.action === 'merge' && name && name !== item.target!.name ? [name] : [];
  });
  // Saving runs the same check, so nothing that passes here can be rejected there.
  const problem = draftProblem(discovery, selection.additions);
  const invalid = !!problem || !added.every(usable);
  // Saving first and then finding nothing to replace would look like a failure.
  const manual =
    selected.length > 0 &&
    selected.every((item) => item.action !== 'reuse' && replaceableNow(item) === 0);
  const all = candidates.filter(available);
  return (
    <div className="discovery">
      {advice.size > 0 && (
        <div className="discovery-next" data-advice role="status">
          <Sparkles aria-hidden size={16} />
          <span>
            {t('AI suggested {0} choices. Accepted ones are selected below.', advice.size)}
          </span>
          <Button
            size="sm"
            variant="secondary"
            label={t('Dismiss all')}
            isDisabled={disabled}
            onClick={() => settle([...advice.keys()], false)}
          />
          <Button
            size="sm"
            variant="primary"
            label={t('Accept all')}
            isDisabled={disabled}
            onClick={() => settle([...advice.keys()], true)}
          />
        </div>
      )}
      {discovery.tokens.length > 0 && (
        <div className="discovery-next">
          <span>{t('Saved draft · {0} tokens', discovery.tokens.length)}</span>
          <Button
            size="sm"
            variant="ghost"
            label={t('Edit in Organize')}
            isDisabled={disabled}
            onClick={() => open('organize')}
          />
          <Button
            size="sm"
            variant="ghost"
            label={t('Review its replacements')}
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
        const choices = items.filter(available);
        // A variable already exists for combined values. Creating a second one would not help.
        const undecided = items
          .filter((item) => !item.drafted && item.reason !== 'compound')
          .map((item) => item.key);
        return (
          <details
            key={action}
            className="discovery-group"
            data-action={action}
            open={!!term || !!expanded[action]}
          >
            <summary
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('input')) return;
                e.preventDefault();
                if (!term) setExpanded({ ...expanded, [action]: !expanded[action] });
              }}
            >
              {choices.length > 0 && (
                <GroupCheckbox
                  label={t('Select all') + ' · ' + t(title)}
                  states={choices.map(checked)}
                  disabled={disabled}
                  change={(value) => check(choices, value)}
                />
              )}
              <span>
                <strong>{t(title)}</strong>
                <small>{t(detail)}</small>
              </span>
              <span>
                {choices.length > 0
                  ? t('{0} of {1} selected', choices.filter(checked).length, items.length)
                  : t('{0} items', items.length)}
              </span>
            </summary>
            {action === 'decide' && undecided.length > 1 && (
              <div className="discovery-action">
                <span>{t('Apply to all {0}', undecided.length)}</span>
                <Button
                  size="sm"
                  variant="secondary"
                  label={t('Create token')}
                  isDisabled={disabled}
                  onClick={() => choose(undecided, 'create')}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  label={t('No action')}
                  isDisabled={disabled}
                  onClick={() => choose(undecided, 'ignore')}
                />
              </div>
            )}
            {items.map((item) => (
              <DiscoveryRow
                key={item.key}
                item={item}
                advice={advice.get(item.key)}
                resolve={(adopt) => settle([item.key], adopt)}
                label={labels[item.category]}
                name={nameOf(item)}
                targetName={targetNameOf(item)}
                replaceable={replaceableNow(item)}
                usable={usable(nameOf(item))}
                rename={(name) => setNames({ ...names, [item.key]: name })}
                checked={checked(item)}
                check={(value) => check([item], value)}
                choose={(value) => choose([item.key], value)}
                disabled={disabled}
              />
            ))}
          </details>
        );
      })}
      {all.length > 0 && (
        <div className="discovery-submit">
          <div>
            <strong>{t('{0} selected', selected.length)}</strong>
            <button
              type="button"
              disabled={disabled || selected.length === all.length}
              onClick={() => check(all, true)}
            >
              {t('Select all')}
            </button>
            <button
              type="button"
              disabled={disabled || !Object.keys(checks).length}
              onClick={() => setChecks({})}
            >
              {t('Recommended only')}
            </button>
            <button
              type="button"
              disabled={disabled || !selected.length}
              onClick={() => check(all, false)}
            >
              {t('Clear')}
            </button>
          </div>
          {invalid && (
            <small role="alert">
              {problem && problem !== duplicateName
                ? detailError(problem)
                : t('Use a new name starting with -- for each token.')}
            </small>
          )}
          {manual && (
            <small>
              {t('These values need manual editing. Save them as a draft to use the tokens.')}
            </small>
          )}
          <Button
            size="sm"
            variant="secondary"
            label={t('Save draft only')}
            isDisabled={disabled || invalid || !selection.additions.length}
            onClick={() => save(selection)}
          />
          <Button
            size="sm"
            variant="primary"
            label={t('Review replacements')}
            isDisabled={disabled || invalid || manual || !selected.length}
            onClick={() => proceed(selection)}
          />
        </div>
      )}
    </div>
  );
}
