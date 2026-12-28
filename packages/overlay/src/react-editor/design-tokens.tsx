import { PageImpact, type ImpactContext } from './page-impact.js';
import { useMessages, detailError } from './language.js';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { SwatchBook } from 'lucide-react';
import type { SourcePreviewFile } from '@tenaoshi/core';
import type { EditorConfig } from '../editor-html.js';
import { SourceDiff } from './staged-controls.js';
import './design-tokens.css';

type Duplicates = {
  items: {
    file: string;
    selector: string;
    declaration: string;
    earlier: string;
    later: string;
    id: string | null;
  }[];
  limited: boolean;
  skipped: number;
};
type Site = { file: string; line: number; label: string; id: string | null };
type Token = Site & { name: string; value: string; theme: boolean; kind?: string };
type Scan = {
  definitions: (Token & { rowKey: string })[];
  migrations: (Site & { value: string; key: string })[];
  choices: Record<string, string[]>;
  uses: Record<string, Site[]>;
  limited: boolean;
  skipped: number;
};
const location = (site: Site) => site.file + ':' + site.line + ' · ' + site.label;

type TokenRequestMode = 'scan' | 'duplicates' | 'preview' | 'apply';
function tokenRequest(
  mode: TokenRequestMode,
  duplicates: boolean,
  migrating: boolean,
  target: string,
  value: string,
) {
  if (mode === 'scan') return { action: 'scan-tokens' };
  if (mode === 'duplicates') return { action: 'scan-duplicates' };
  const apply = mode === 'apply';
  if (duplicates) return { action: 'remove-duplicate', target, apply };
  if (migrating) return { action: 'migrate-token', target, definition: value, apply };
  return { action: 'edit-token', target, value, apply };
}

function MigrationFields({
  scan,
  pending,
  target,
  value,
  onTarget,
  onValue,
}: {
  scan: Scan;
  pending: boolean;
  target: string;
  value: string;
  onTarget(id: string): void;
  onValue(value: string): void;
}) {
  const t = useMessages();
  const literal = scan.migrations.find((item) => item.id === target);
  const eligible = literal && scan.choices[literal.key];
  const choices = useMemo(() => {
    if (!eligible?.length) return [];
    const ids = new Set(eligible);
    return scan.definitions.filter(({ id }) => id && ids.has(id));
  }, [scan.definitions, eligible]);
  return (
    <>
      <label>
        {t('CSS declaration')}
        <select
          disabled={pending}
          value={target}
          onChange={(e) => {
            onTarget(e.target.value);
          }}
        >
          <option value="" disabled>
            {t('Choose a declaration')}
          </option>
          {scan.migrations.map((site) => (
            <option key={site.id} value={site.id!}>
              {location(site)} · {site.value}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('Existing token')}
        <select
          disabled={!literal || pending}
          value={value}
          onChange={(e) => {
            onValue(e.target.value);
          }}
        >
          <option value="" disabled>
            {t('Choose a token')}
          </option>
          {choices.map((d) => (
            <option key={d.id} value={d.id!}>
              var({d.name}) · {d.value} · {location(d)}
            </option>
          ))}
        </select>
      </label>
      <p>
        {t(
          'Only tokens in the same stylesheet are shown. Check for runtime overrides before applying.',
        )}
      </p>
    </>
  );
}

function ScanNotice({ scan }: { scan?: Scan }) {
  const t = useMessages();
  if (!scan || (!scan.limited && !scan.skipped)) return null;
  return (
    <p>
      {t('Partial scan · {0} skipped', scan.skipped)}{' '}
      {scan.limited ? t('· scan limit reached') : ''}
    </p>
  );
}

function DuplicateChoices({
  duplicates,
  pending,
  target,
  onTarget,
}: {
  duplicates: Duplicates;
  pending: boolean;
  target: string;
  onTarget(id: string): void;
}) {
  const t = useMessages();
  return (
    <>
      {' '}
      {(duplicates.limited || duplicates.skipped > 0) && (
        <p>{t('Partial scan. Some files or matches are omitted.')}</p>
      )}
      {!duplicates.items.length && <p>{t('No duplicate declarations found.')}</p>}
      {duplicates.items.map((item) => (
        <label
          key={item.id ?? JSON.stringify([item.file, item.earlier, item.later])}
          className="duplicate-choice"
        >
          <input
            type="radio"
            name="css-duplicate"
            disabled={!item.id || pending}
            checked={item.id === target}
            onChange={() => {
              onTarget(item.id!);
            }}
          />
          <span>
            <strong>{item.selector}</strong> · <code>{item.declaration}</code>
            <small>
              {item.file} ·{' '}
              {item.id
                ? t('Remove {0} · Keep {1}', item.earlier, item.later)
                : t('Read only · {0} and {1}', item.earlier, item.later)}
            </small>
          </span>
        </label>
      ))}
    </>
  );
}

function tokenUses(scan: Scan | undefined, token: Token) {
  return {
    direct: scan?.uses[token.name] ?? [],
    utilities: token.theme ? (scan?.uses['utility:' + token.name] ?? []) : [],
  };
}

function TokenEditor({
  token,
  scan,
  target,
  value,
  pending,
  disabled,
  files,
  impactContext,
  onAllow,
  onTarget,
  onValue,
}: {
  token: Token;
  scan?: Scan;
  target: string;
  value: string;
  pending: boolean;
  disabled: boolean;
  files?: SourcePreviewFile[];
  impactContext: ImpactContext;
  onAllow(id: string): void;
  onTarget(id: string): void;
  onValue(value: string): void;
}) {
  const t = useMessages();
  const sites = useMemo(() => {
    const { direct, utilities } = tokenUses(scan, token);
    // Read-only references can share a source line. Distinguish occurrences
    // within the same location without tying unrelated rows to list order.
    const occurrences = new Map<string, number>();
    return [...direct, ...utilities].map((site) => {
      const key = site.id ?? location(site);
      const occurrence = occurrences.get(key) ?? 0;
      occurrences.set(key, occurrence + 1);
      return { ...site, rowKey: JSON.stringify([key, occurrence]) };
    });
  }, [scan, token]);
  return (
    <>
      <p>
        {t('Current value')} · {token.value}
      </p>
      {token.id && target === token.id && (
        <details>
          <summary>{t('MCP permission · proposals by default')}</summary>
          <p>
            {t(
              'Allow one direct change to this definition and all its uses. Give the agent the exact label below for apply_permitted_token. The permission ends after one attempt, after 60 seconds or on disconnect. Independent of preview sharing. External agents retain their own filesystem permissions.',
            )}
          </p>
          <button
            disabled={disabled}
            onClick={() => {
              onAllow(token.id!);
            }}
          >
            {t('Allow for 60 seconds')} · {token.name} · {token.file}:{token.line}
          </button>
        </details>
      )}
      {!token.id && (
        <p>
          {t(
            'This definition is read-only. Dynamic or scoped definitions must be edited in source.',
          )}
        </p>
      )}
      <label>
        {t('Apply to')}
        <select
          disabled={pending}
          value={target}
          onChange={(e) => {
            onTarget(e.target.value);
          }}
        >
          <option value={token.id ?? ''} disabled={!token.id}>
            {t('Shared definition')} · {location(token)}
          </option>
          {sites.map((site) => (
            <option key={site.rowKey} disabled={!site.id} value={site.id ?? site.rowKey}>
              {t('One reference')} · {location(site)}
              {site.id ? '' : t(' (read-only)')}
            </option>
          ))}
        </select>
      </label>
      <p>
        {target === token.id
          ? t('Changes the definition for all consumers, including uses outside this scan.')
          : t(
              'Replaces only this source reference with a literal. Repeated instances share that source.',
            )}
      </p>
      <label>
        {t('New value')}
        <input
          value={value}
          placeholder={t('#2563eb or 1rem')}
          disabled={!target || pending}
          onChange={(e) => {
            onValue(e.target.value);
          }}
        />
      </label>
      {(!files || target !== token.id) && (
        <p>
          {t(
            'Preview impact unverified · Inheritance and overrides may change which definition applies. Other routes and dynamic uses may be missing.',
          )}
        </p>
      )}
      <ScanNotice scan={scan} />
      {files && target === token.id && <PageImpact context={impactContext} files={files} />}
      {files && <SourceDiff files={files} />}
      <p>
        {t(
          sites.length === 1
            ? 'Source candidates at scan time · {0} name match across all definitions'
            : 'Source candidates at scan time · {0} name matches across all definitions',
          sites.length,
        )}
      </p>
      {sites.map((site) => (
        <p key={site.rowKey}>{location(site)}</p>
      ))}
    </>
  );
}

function TokenList({
  scan,
  query,
  setQuery,
  disabled,
  onDuplicates,
  onMigrate,
  onSelect,
}: {
  scan: Scan;
  query: string;
  setQuery(query: string): void;
  disabled: boolean;
  onDuplicates(): void;
  onMigrate(): void;
  onSelect(item: Token): void;
}) {
  const t = useMessages();
  const term = query.toLowerCase();
  const filtered = term
    ? scan.definitions.filter((item) =>
        (item.name + ' ' + item.file + ' ' + item.value).toLowerCase().includes(term),
      )
    : scan.definitions;
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        isDisabled={disabled}
        label={t('Find duplicate CSS')}
        onClick={onDuplicates}
      />
      {scan.migrations.length > 0 && (
        <Button
          size="sm"
          variant="secondary"
          label={t('Replace CSS literals ({0})', scan.migrations.length)}
          onClick={onMigrate}
        />
      )}
      <input
        type="search"
        aria-label={t('Filter tokens')}
        placeholder={t('Search by token, value or file')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ScanNotice scan={scan} />
      {!filtered.length && <p>{t('No matching definitions.')}</p>}
      {filtered.map((item) => {
        const { direct, utilities } = tokenUses(scan, item);
        return (
          <button
            type="button"
            className="token-row"
            key={item.rowKey}
            onClick={() => onSelect(item)}
          >
            <span
              className="token-swatch"
              style={{ backgroundColor: item.kind === 'color' ? item.value : undefined }}
            />
            <span>
              <strong>{item.name}</strong>
              <small>{location(item)}</small>
            </span>
            <span>
              {item.value}
              <small>
                {item.id ? '' : t('Read-only · ')}
                {t('{0} references', direct.length + utilities.length)}
              </small>
            </span>
          </button>
        );
      })}
    </>
  );
}

function useTokenReview(config: EditorConfig, disabled: boolean) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [scan, setScan] = useState<Scan>();
  const [duplicates, setDuplicates] = useState<Duplicates>();

  const [token, setToken] = useState<Token>();
  const [migrating, setMigrating] = useState(false);
  const [target, setTarget] = useState('');
  const [value, setValue] = useState('');
  const [files, setFiles] = useState<SourcePreviewFile[]>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    if (!duplicates || !files) return;
    const diff = dialog.current?.querySelector<HTMLElement>('.source-diff-file pre');
    diff?.focus({ preventScroll: true });
    diff?.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' });
  }, [duplicates, files]);

  function reset() {
    setFiles(undefined);
    setError('');
  }
  async function request(mode: TokenRequestMode) {
    if (pending || disabled) return;
    setPending(true);
    setError('');
    try {
      const response = await fetch(config.annotationsUrl!, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(tokenRequest(mode, !!duplicates, migrating, target, value)),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load tokens.');
      if (mode === 'scan') {
        // Read-only declarations can share a file, line and name. Use the position
        // in this immutable scan, before filtering, when no edit ID is available.
        setScan({
          ...result,
          definitions: result.definitions.map((item: Token, position: number) => ({
            ...item,
            rowKey: item.id ?? 'readonly-' + position,
          })),
        });
      } else if (mode === 'duplicates') setDuplicates(result);
      else if (mode === 'preview') {
        if (!result.files.length) throw new Error('No source changes.');
        setFiles(result.files);
      } else dialog.current?.close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load tokens.');
      setFiles(undefined);
    } finally {
      setPending(false);
    }
  }

  function showList() {
    setDuplicates(undefined);
    setToken(undefined);
    setMigrating(false);
    reset();
  }
  function selectToken(item: Token) {
    setToken(item);
    setTarget(item.id ?? '');
    setValue(item.id ? item.value : '');
    reset();
  }
  function changeTarget(id: string) {
    reset();
    setTarget(id);
    if (migrating) setValue('');
  }
  function changeValue(next: string) {
    reset();
    setValue(next);
  }
  return {
    dialog,
    scan,
    duplicates,
    token,
    migrating,
    target,
    value,
    files,
    pending,
    error,
    request,
    reset,
    showList,
    selectToken,
    changeTarget,
    changeValue,
    editing: !!token || migrating || !!duplicates,
    canReview: !!target && (!!duplicates || !!value.trim()),
    open() {
      showList();
      setScan(undefined);
      dialog.current?.showModal();
      void request('scan');
    },
    findDuplicates() {
      reset();
      setTarget('');
      void request('duplicates');
    },
    migrate() {
      reset();
      setTarget('');
      setValue('');
      setMigrating(true);
    },
  };
}

export function DesignTokens({
  impactContext,
  config,
  disabled,
  allow,
}: {
  impactContext: ImpactContext;
  allow: (id: string) => void;
  config: EditorConfig;
  disabled: boolean;
}) {
  const t = useMessages();

  const [query, setQuery] = useState('');
  const review = useTokenReview(config, disabled);
  const {
    dialog,
    scan,
    duplicates,
    token,
    migrating,
    target,
    value,
    files,
    pending,
    error,
    editing,
  } = review;
  return (
    <>
      <IconButton
        className="token-trigger"
        label={t('Design tokens')}
        tooltip={t('Design tokens')}
        size="sm"
        variant="ghost"
        icon={<Icon icon={SwatchBook} size="sm" />}
        isDisabled={disabled || pending}
        onClick={() => {
          setQuery('');
          review.open();
        }}
      />
      <dialog
        className="staged-dialog token-dialog"
        onClose={review.reset}
        ref={dialog}
        aria-label={t('Design tokens')}
        onCancel={(e) => {
          if (pending) e.preventDefault();
        }}
      >
        <div className="staged-dialog-body">
          <TokenHeader review={review} />
          <div className="staged-review" aria-busy={pending}>
            {pending && <p role="status">{t('Reading source…')}</p>}
            {scan && migrating && (
              <>
                <MigrationFields
                  scan={scan}
                  pending={pending}
                  target={target}
                  value={value}
                  onTarget={review.changeTarget}
                  onValue={review.changeValue}
                />
                {files && <SourceDiff files={files} />}
              </>
            )}
            {duplicates && (
              <>
                <DuplicateChoices
                  duplicates={duplicates}
                  pending={pending}
                  target={target}
                  onTarget={review.changeTarget}
                />
                {files && <SourceDiff files={files} />}
              </>
            )}
            {scan && !editing && !pending && (
              <TokenList
                scan={scan}
                query={query}
                setQuery={setQuery}
                disabled={disabled}
                onDuplicates={review.findDuplicates}
                onMigrate={review.migrate}
                onSelect={review.selectToken}
              />
            )}
            {token && (
              <TokenEditor
                token={token}
                scan={scan}
                target={target}
                value={value}
                pending={pending}
                disabled={disabled}
                files={files}
                impactContext={impactContext}
                onAllow={(id) => {
                  allow(id);
                  dialog.current?.close();
                }}
                onTarget={review.changeTarget}
                onValue={review.changeValue}
              />
            )}
            {error && (
              <p className="staged-error" role="alert">
                {detailError(error)}
              </p>
            )}
          </div>
          <TokenFooter review={review} disabled={disabled} />
        </div>
      </dialog>
    </>
  );
}

type TokenReview = ReturnType<typeof useTokenReview>;

function TokenHeader({ review }: { review: TokenReview }) {
  const t = useMessages();
  const { duplicates, token, pending, dialog } = review;
  return (
    <header>
      <div>
        <h2>{duplicates ? t('Duplicate CSS') : (token?.name ?? t('Design tokens'))}</h2>
        <p>
          {duplicates
            ? t('Only adjacent identical declarations can be removed.')
            : token
              ? location(token)
              : t('CSS variables and Tailwind theme values')}
        </p>
      </div>
      <Button
        size="sm"
        variant="ghost"
        label={t('Close')}
        isDisabled={pending}
        onClick={() => dialog.current?.close()}
      />
    </header>
  );
}

function TokenFooter({ review, disabled }: { review: TokenReview; disabled: boolean }) {
  const t = useMessages();
  const { editing, pending, files } = review;
  return (
    <footer>
      {editing ? (
        <>
          <Button
            variant="secondary"
            size="sm"
            label={t('All tokens')}
            isDisabled={pending}
            onClick={review.showList}
          />
          <Button
            size="sm"
            label={files ? t('Apply change') : t('Review change')}
            isDisabled={pending || disabled || !review.canReview}
            onClick={() => void review.request(files ? 'apply' : 'preview')}
          />
        </>
      ) : (
        <p>{t('Static hex colors and lengths · select a token to see its scope')}</p>
      )}
    </footer>
  );
}
