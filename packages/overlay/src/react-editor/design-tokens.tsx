import { VisualRegressionReview } from './visual-regression-review.js';
import {
  Dashboard,
  type DashboardData,
  type DashboardTarget,
  type AuditFilter,
} from './token-dashboard.js';
import { TokenAuditPanel } from './token-audit.js';
import { LiteralMigration, TokenMigration } from './token-migration.js';
import { TokenExport } from './token-export.js';
import { TokenOrganizer, type Organizer } from './token-organizer.js';
import {
  addTriagedTokens,
  type BrandSet,
  type TokenPolicy,
  type DraftToken,
  type TriageAction,
} from '@tenaoshi/design-system';
import { AnalysisPanel } from './token-analysis.js';
import type { TokenAnalysis } from '@tenaoshi/design-system';
import { DiscoveryList, type Discovery, type TokenSelection } from './token-discovery.js';
import type { TokenPick } from './token-picks.js';
import { AgentBar, useAgentActivity, type AgentTask } from './agent-link.js';
import { PageImpact, type ImpactContext } from './page-impact.js';
import { useMessages, detailError } from './language.js';
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from 'react';
import { Button } from '@astryxdesign/core/Button';
import { WorkspaceNav, type WorkspacePage } from './token-workspace.js';
import { ComponentExplorer } from './component-explorer.js';
import { TokenHistory } from './token-history.js';
import { SwatchBook, PanelsTopLeft } from 'lucide-react';
import type { SourcePreviewFile } from '@tenaoshi/core';
import type { EditorConfig } from '../editor-html.js';
import { SourceDiff } from './staged-controls.js';
import { MenuItem } from './toolbar-menu.js';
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

type TokenRequestMode =
  | 'dashboard'
  | 'organize'
  | 'save-draft'
  | 'reject-draft'
  | 'analyze'
  | 'discover'
  | 'scan'
  | 'duplicates'
  | 'preview'
  | 'apply';
function tokenRequest(
  mode: TokenRequestMode,
  duplicates: boolean,
  migrating: boolean,
  target: string,
  value: string,
) {
  if (mode === 'dashboard') return { action: 'token-dashboard', recordHistory: true };
  if (mode === 'organize') return { action: 'organize-tokens' };
  if (mode === 'analyze') return { action: 'analyze-tokens' };
  if (mode === 'discover') return { action: 'discover-tokens' };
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

function ScanNotice({ scan }: { scan?: Pick<Scan, 'limited' | 'skipped'> }) {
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
  onDashboard,
  onOrganize,
  onAnalyze,
  onDiscover,
  onDuplicates,
  onMigrate,
  onSelect,
}: {
  scan: Scan;
  query: string;
  setQuery(query: string): void;
  disabled: boolean;
  onDashboard(): void;
  onOrganize(): void;
  onAnalyze(): void;
  onDiscover(): void;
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
      <Button size="sm" isDisabled={disabled} label={t('Dashboard')} onClick={onDashboard} />
      <Button
        size="sm"
        variant="secondary"
        isDisabled={disabled}
        label={t('Discover')}
        onClick={onDiscover}
      />
      <Button
        size="sm"
        variant="secondary"
        isDisabled={disabled}
        label={t('Analyze')}
        onClick={onAnalyze}
      />
      <Button
        size="sm"
        variant="secondary"
        isDisabled={disabled}
        label={t('Organize')}
        onClick={onOrganize}
      />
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

// Server validation may reorder object keys when a saved snapshot is restored.
function draftKey(value: unknown) {
  return JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]]),
        )
      : item,
  );
}
function useTokenReview(config: EditorConfig, disabled: boolean) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [scan, setScan] = useState<Scan>();
  const t = useMessages();
  const [section, setSection] = useState<'components' | 'history'>();
  const [dashboard, setDashboard] = useState<DashboardData>();
  const [filter, setFilter] = useState<AuditFilter>();
  const [draftView, setDraftView] = useState<'Export' | 'Migrate' | 'Audit' | null>(null);
  const afterSave = useRef(false);
  useLayoutEffect(() => {
    if (draftView === 'Export') {
      dialog.current?.querySelector<HTMLSelectElement>('.token-export select')?.focus();
    }
  }, [draftView]);
  const [shown, setShown] = useState(false);
  const [setup, setSetup] = useState(false);
  const [organizer, setOrganizer] = useState<Organizer>();
  const [rows, setRows] = useState<DraftToken[]>([]);
  const [brands, setBrands] = useState<BrandSet | null>(null);
  const [policy, setPolicy] = useState<TokenPolicy | null>(null);
  const dirty =
    !!organizer &&
    draftKey([brands, rows, policy]) !==
      draftKey([organizer.brands, organizer.draft, organizer.policy]);
  const compositionGuard = useRef<(() => boolean) | null>(null);
  const canLeave = () =>
    (compositionGuard.current?.() ?? true) &&
    (!dirty || window.confirm(t('Discard unsaved token changes?')));
  const [analysis, setAnalysis] = useState<TokenAnalysis>();
  const [discovery, setDiscovery] = useState<Discovery>();
  const [picked, setPicked] = useState<{ variables?: string[]; chosen: TokenPick[] }>();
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

  useLayoutEffect(() => {
    if (!afterSave.current || pending) return;
    afterSave.current = false;
    dialog.current?.querySelector<HTMLButtonElement>('button[data-export-draft]:enabled')?.focus();
  }, [pending, organizer]);

  function reset() {
    setFiles(undefined);
    setError('');
  }
  async function request(mode: TokenRequestMode, destination?: WorkspacePage) {
    if (pending || disabled) return;
    setPending(true);
    setError('');
    try {
      const saving = organizer && (mode === 'save-draft' || mode === 'reject-draft');
      const nextBrands = mode === 'reject-draft' ? organizer?.brands : brands;
      const nextPolicy = mode === 'reject-draft' ? organizer?.policy : policy;
      const tokens = mode === 'reject-draft' ? organizer?.draft : rows;
      const response = await fetch(config.annotationsUrl!, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(
          saving
            ? {
                action: 'save-token-draft',
                revision: organizer.revision,
                tokens,
                brands: nextBrands,
                policy: nextPolicy,
              }
            : tokenRequest(mode, !!duplicates, migrating, target, value),
        ),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load tokens.');
      if (saving && tokens) {
        const saved = {
          ...organizer,
          brands: nextBrands ?? null,
          policy: nextPolicy ?? null,
          revision: result.revision,
          draft: tokens,
          proposal: null,
        };
        afterSave.current = mode === 'save-draft';
        setOrganizer(saved);
        if (dashboard) setDashboard({ ...dashboard, organizer: saved });
        setRows(tokens);
        setPolicy(saved.policy);
        setBrands(saved.brands);
      } else if (mode === 'dashboard') {
        showList();
        setDashboard(result);
        if (destination === 'components' || destination === 'history') setSection(destination);
        else if (destination === 'discover')
          setDiscovery(await post({ action: 'discover-tokens' }));
        else if (destination === 'organize') {
          setOrganizer(result.organizer);
          setRows(result.organizer.draft);
          setPolicy(result.organizer.policy);
          setBrands(result.organizer.brands);
        }
      } else if (mode === 'organize') {
        clearPage();
        setOrganizer(result);
        if (dashboard) setDashboard({ ...dashboard, organizer: result });
        if (destination === 'Audit' || destination === 'Export' || destination === 'Migrate')
          setDraftView(destination);
        setRows(result.draft);
        setPolicy(result.policy);
        setBrands(result.brands);
      } else if (mode === 'scan') {
        // Read-only declarations can share a file, line and name. Use the position
        // in this immutable scan, before filtering, when no edit ID is available.
        setScan({
          ...result,
          definitions: result.definitions.map((item: Token, position: number) => ({
            ...item,
            rowKey: item.id ?? 'readonly-' + position,
          })),
        });
      } else if (mode === 'discover' || mode === 'analyze') {
        clearPage();
        if (mode === 'discover') setDiscovery(result);
        else setAnalysis(result);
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

  async function post(body: object) {
    const response = await fetch(config.annotationsUrl!, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not load tokens.');
    return result;
  }
  async function updateDiscovery(update: () => Promise<Discovery>) {
    if (pending || disabled) return;
    setPending(true);
    setError('');
    try {
      setDiscovery(await update());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load tokens.');
    } finally {
      setPending(false);
    }
  }
  function chooseActions(keys: string[], action: TriageAction) {
    const choices = keys.map((key) => ({ key, action }));
    void updateDiscovery(() => post({ action: 'save-triage', choices }));
  }
  function resolveAdvice(keys: string[], adopt: boolean) {
    void updateDiscovery(() => post({ action: 'resolve-advice', keys, adopt }));
  }
  function refreshDiscovery() {
    void updateDiscovery(() => post({ action: 'discover-tokens' }));
  }
  /** Save the picked tokens and carry the same picks over to the source review. */
  function saveSelection({ additions, reused }: TokenSelection, review: boolean) {
    const variables = reused.length ? reused.map(({ name }) => name) : undefined;
    void updateDiscovery(async () => {
      if (additions.length) {
        const current: Organizer = await post({ action: 'organize-tokens' });
        // Saving a draft would discard a proposal that nobody has reviewed.
        if (current.proposal) throw new Error('Review the token proposal in Organize first.');
        const draft = addTriagedTokens(current.plan, current.draft, additions);
        const { revision } = await post({
          action: 'save-token-draft',
          revision: current.revision,
          tokens: draft,
          brands: current.brands,
          policy: current.policy,
        });
        if (dashboard) setDashboard({ ...dashboard, organizer: { ...current, draft, revision } });
        const next = await post({ action: 'discover-tokens' });
        if (review) {
          const names = new Map(
            draft.flatMap((row) => (row.level === 'primitive' ? [[row.light, row.name]] : [])),
          );
          setPicked({
            variables,
            chosen: [
              ...reused,
              ...additions.flatMap(({ key, target }): TokenPick[] => {
                const name = names.get(target?.key ?? key);
                return name ? [{ key, name }] : [];
              }),
            ],
          });
        }
        return next;
      }
      const next = await post({ action: 'discover-tokens' });
      if (review && variables) setPicked({ variables, chosen: reused });
      return next;
    });
  }

  function showList() {
    setDashboard(undefined);
    clearPage();
  }
  function clearPage() {
    setSection(undefined);
    setFilter(undefined);
    setDraftView(null);
    setSetup(false);
    setOrganizer(undefined);
    setRows([]);
    setPolicy(null);
    setBrands(null);
    setAnalysis(undefined);
    setDiscovery(undefined);
    setPicked(undefined);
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
    dashboard,
    filter,
    setup,
    section,
    compositionGuard,
    switchPage(page: WorkspacePage) {
      if (!canLeave() || pending || disabled) return;
      if (page === 'dashboard' || page === 'components' || page === 'history')
        void request('dashboard', page);
      else if (page === 'discover' || page === 'analyze') void request(page);
      else if (organizer && !dirty) {
        setFilter(undefined);
        setSetup(false);
        setDraftView(page === 'organize' ? null : page);
      } else void request('organize', page);
    },
    overview: !section && !!dashboard && !organizer && !analysis && !discovery,
    navigate(target: DashboardTarget, filter?: AuditFilter) {
      if (!dashboard || !canLeave()) return;
      if (target === 'discover' || target === 'analyze') {
        void request(target);
        return;
      }
      setFilter(filter);
      setOrganizer(dashboard.organizer);
      setRows(dashboard.organizer.draft);
      setPolicy(dashboard.organizer.policy);
      setBrands(dashboard.organizer.brands);
      setSetup(target === 'setup');
      setDraftView(target === 'setup' || target === 'organize' ? null : target);
    },
    draftView,
    setDraftView(view: typeof draftView) {
      setFilter(undefined);
      setDraftView(view);
    },
    setPending,
    updateOrganizer(next: Organizer) {
      setOrganizer(next);
      if (dashboard) setDashboard({ ...dashboard, organizer: next });
    },
    organizer,
    rows,
    setRows,
    brands,
    setBrands,
    policy,
    setPolicy,
    dirty,
    canLeave,
    analysis,
    discovery,
    picked,
    setPicked,
    chooseActions,
    resolveAdvice,
    saveSelection,
    refreshDiscovery,
    editing: !!token || migrating || !!duplicates,
    canReview: !!target && (!!duplicates || !!value.trim()),
    open(workspace = false, page?: WorkspacePage) {
      showList();
      setScan(undefined);
      dialog.current?.showModal();
      setShown(true);
      void request(workspace ? 'dashboard' : 'scan', page);
    },
    shown,
    closed() {
      setShown(false);
      showList();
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

export type DesignTokensHandle = { open: (page: WorkspacePage) => void };

function agentTask(page: WorkspacePage, scanned: boolean): AgentTask | undefined {
  if (!scanned || page === 'history' || page === 'Export') return;
  return page === 'analyze' ? 'discover' : page;
}

/** Ask for help with the current page, and bring results in as soon as they arrive. */
function TokenAgent({
  review,
  config,
  page,
  disabled,
  connect,
}: {
  review: TokenReview;
  config: EditorConfig;
  page: WorkspacePage;
  disabled: boolean;
  connect: () => void;
}) {
  const t = useMessages();
  const { discovery, organizer, dirty, pending } = review;
  const task = agentTask(page, !!(discovery || organizer || review.analysis || review.dashboard));
  const activity = useAgentActivity(config, review.shown && !!task);
  const stale =
    !!discovery &&
    !!activity &&
    (activity.adviceAt !== discovery.adviceAt || activity.proposal !== discovery.proposal);
  const { refreshDiscovery } = review;
  const refresh = useRef(refreshDiscovery);
  useEffect(() => {
    refresh.current = refreshDiscovery;
  });
  const adviceAt = activity?.adviceAt;
  const proposal = activity?.proposal;
  useEffect(() => {
    // One attempt per arrival. A failed scan must not turn into a loop.
    if (stale && !pending) refresh.current();
    // oxlint-disable-next-line react/exhaustive-deps -- Scan results must not retrigger this.
  }, [adviceAt, proposal, pending]);
  // The list shows its own suggestions, so a second bar would repeat them.
  if (!task || review.picked || discovery?.advice.length) return null;
  const load = () => {
    if (review.canLeave()) void review.request('organize', 'organize');
  };
  const arrived =
    activity?.proposal && (discovery || (organizer && !organizer.proposal) || review.overview)
      ? { text: t('AI proposed a token draft'), label: t('Review in Organize'), open: load }
      : activity?.advice && !discovery
        ? {
            text: t('AI suggested {0} token choices', activity.advice),
            label: t('Review in Discover'),
            open: () => {
              if (review.canLeave()) void review.request('discover');
            },
          }
        : undefined;
  return (
    <AgentBar
      key={task}
      task={task}
      activity={activity}
      arrived={arrived}
      disabled={disabled || pending || (dirty && !!arrived && !organizer)}
      setup={connect}
    />
  );
}

export function DesignTokens({
  ref,
  connect,
  impactContext,
  config,
  disabled,
  allow,
}: {
  ref?: Ref<DesignTokensHandle>;
  /** Open the steps that connect a coding agent. */
  connect: () => void;
  impactContext: ImpactContext;
  allow: (id: string) => void;
  config: EditorConfig;
  disabled: boolean;
}) {
  const t = useMessages();

  const [query, setQuery] = useState('');
  const review = useTokenReview(config, disabled);
  useImperativeHandle(ref, () => ({
    open(target) {
      if (disabled) return;
      setQuery('');
      review.open(true, target);
    },
  }));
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
  const page: WorkspacePage =
    review.section ??
    (review.analysis
      ? 'analyze'
      : review.discovery
        ? 'discover'
        : review.organizer
          ? (review.draftView ?? 'organize')
          : 'dashboard');
  return (
    <>
      <MenuItem
        icon={PanelsTopLeft}
        label={t('Design system')}
        disabled={disabled || pending}
        onClick={() => {
          setQuery('');
          review.open(true);
        }}
      />
      <MenuItem
        icon={SwatchBook}
        label={t('Design tokens')}
        disabled={disabled || pending}
        onClick={() => {
          setQuery('');
          review.open();
        }}
      />
      <dialog
        className={'staged-dialog token-dialog' + (review.dashboard ? ' token-workspace' : '')}
        onClose={review.closed}
        ref={dialog}
        aria-label={t('Design tokens')}
        onCancel={(e) => {
          if (pending || !review.canLeave()) e.preventDefault();
        }}
      >
        <div className="staged-dialog-body">
          <TokenHeader review={review} />
          {review.dashboard && (
            <WorkspaceNav
              current={page}
              dirty={review.dirty}
              count={
                review.organizer ? review.rows.length : review.dashboard.organizer.draft.length
              }
              disabled={pending || disabled}
              select={review.switchPage}
            />
          )}
          <div className="staged-review" aria-busy={pending} key={page}>
            <TokenAgent
              review={review}
              config={config}
              page={page}
              disabled={disabled}
              connect={connect}
            />
            {review.dashboard && review.section && (
              <fieldset className="token-dashboard" disabled={pending || disabled}>
                {review.section === 'components' ? (
                  <ComponentExplorer
                    compositionGuard={review.compositionGuard}
                    revision={review.dashboard.organizer.revision}
                    summary={review.dashboard.summary}
                    pending={review.setPending}
                    done={() => dialog.current?.close()}
                    expanded
                    editor={impactContext.editor}
                    config={config}
                    graph={review.dashboard.summary.audit?.graph ?? []}
                  />
                ) : (
                  <TokenHistory
                    expanded
                    entries={review.dashboard.history}
                    failed={review.dashboard.historyError}
                    skipped={
                      !!(
                        review.dashboard.summary.limited ||
                        review.dashboard.summary.skipped ||
                        review.dashboard.summary.error
                      )
                    }
                  />
                )}
              </fieldset>
            )}
            {pending && <p role="status">{t('Reading source…')}</p>}
            {review.overview && review.dashboard && (
              <>
                <ScanNotice scan={review.dashboard.summary} />
                <Dashboard
                  compositionGuard={review.compositionGuard}
                  pending={review.setPending}
                  done={() => dialog.current?.close()}
                  editor={impactContext.editor}
                  config={config}
                  data={review.dashboard}
                  open={review.navigate}
                  disabled={pending || disabled}
                />
              </>
            )}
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
            {review.organizer && (
              <>
                <ScanNotice scan={review.organizer.plan} />
                {review.draftView === 'Audit' ? (
                  <TokenAuditPanel
                    filter={review.filter}
                    disabled={disabled || pending}
                    pending={review.setPending}
                    done={() => review.dialog.current?.close()}
                    config={config}
                    revision={review.organizer.revision}
                  />
                ) : review.draftView === 'Migrate' ? (
                  <>
                    <VisualRegressionReview />
                    <TokenMigration
                      config={config}
                      revision={review.organizer.revision}
                      context={impactContext}
                      disabled={disabled || pending}
                      pending={review.setPending}
                      done={() => review.dialog.current?.close()}
                    />
                  </>
                ) : review.draftView ? (
                  <TokenExport
                    config={config}
                    revision={review.organizer.revision}
                    policy={review.policy}
                    stagePolicy={(value) => {
                      review.setPolicy(value);
                      review.setDraftView(null);
                    }}
                  />
                ) : (
                  <TokenOrganizer
                    modified={review.dirty}
                    config={config}
                    setPending={review.setPending}
                    update={review.updateOrganizer}
                    disabled={disabled}
                    brands={review.brands}
                    setBrands={review.setBrands}
                    editor={impactContext.editor}
                    policy={review.policy}
                    setPolicy={review.setPolicy}
                    start={review.setup}
                    data={review.organizer}
                    rows={review.rows}
                    change={review.setRows}
                    pending={pending}
                    reject={() => void review.request('reject-draft')}
                  />
                )}
              </>
            )}
            {review.analysis && (
              <>
                <ScanNotice scan={review.analysis} />
                <AnalysisPanel report={review.analysis} editor={impactContext.editor} />
              </>
            )}
            {review.discovery && (
              <>
                <ScanNotice scan={review.discovery} />
                {review.picked && (
                  <>
                    <Button
                      size="sm"
                      variant="secondary"
                      label={t('Back to candidates')}
                      isDisabled={pending}
                      onClick={() => review.setPicked(undefined)}
                    />
                    <LiteralMigration
                      config={config}
                      revision={review.discovery.revision}
                      variables={review.picked.variables}
                      chosen={review.picked.chosen}
                      context={impactContext}
                      disabled={disabled || pending}
                      pending={review.setPending}
                      done={() => dialog.current?.close()}
                    />
                  </>
                )}
                {/* Stay mounted so that edited names and selections survive a review. */}
                <div hidden={!!review.picked}>
                  <DiscoveryList
                    discovery={review.discovery}
                    disabled={disabled || pending}
                    choose={review.chooseActions}
                    resolve={review.resolveAdvice}
                    save={(selection) => review.saveSelection(selection, false)}
                    proceed={(selection) => review.saveSelection(selection, true)}
                    open={(target) => void review.request('organize', target)}
                  />
                </div>
              </>
            )}
            {scan &&
              !review.dashboard &&
              !review.organizer &&
              !review.analysis &&
              !review.discovery &&
              !editing &&
              !pending && (
                <TokenList
                  scan={scan}
                  query={query}
                  setQuery={setQuery}
                  disabled={disabled}
                  onDashboard={() => void review.request('dashboard')}
                  onOrganize={() => void review.request('organize')}
                  onAnalyze={() => void review.request('analyze')}
                  onDiscover={() => void review.request('discover')}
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
        <h2>
          {review.section
            ? t(review.section === 'components' ? 'Component catalog' : 'Design System History')
            : review.overview
              ? t('Design System Dashboard')
              : review.draftView
                ? t(review.draftView)
                : review.organizer
                  ? t('Organize')
                  : review.analysis
                    ? t('Analyze')
                    : review.discovery
                      ? t('Discover')
                      : duplicates
                        ? t('Duplicate CSS')
                        : (token?.name ?? t('Design tokens'))}
        </h2>
        <p>
          {review.overview || review.section
            ? t('{0} source files', review.dashboard!.summary.sources)
            : review.draftView
              ? t('Saved draft · {0} tokens', review.rows.length)
              : review.organizer
                ? t('Project draft · source files stay unchanged')
                : review.analysis
                  ? t('Project styles · read-only')
                  : review.discovery
                    ? t('Repeated values sorted by what to do next')
                    : duplicates
                      ? t('Only adjacent identical declarations can be removed.')
                      : token
                        ? location(token)
                        : t('CSS variables and Tailwind theme values')}
          {review.brands && (review.organizer || review.draftView || review.overview) && (
            <>
              {' '}
              · {t('Active brand')} · {review.brands.active}
            </>
          )}
        </p>
      </div>
      <Button
        size="sm"
        variant="ghost"
        label={t('Close')}
        isDisabled={pending}
        onClick={() => {
          if (review.canLeave()) dialog.current?.close();
        }}
      />
    </header>
  );
}

function TokenFooter({ review, disabled }: { review: TokenReview; disabled: boolean }) {
  const t = useMessages();
  const { editing, pending, files } = review;
  return (
    <footer>
      {editing ||
      review.dashboard ||
      review.organizer ||
      review.analysis ||
      review.discovery ||
      (!review.scan && review.error) ? (
        <>
          <Button
            variant="secondary"
            size="sm"
            label={t('All tokens')}
            isDisabled={pending}
            onClick={() => {
              if (review.canLeave()) {
                review.showList();
                if (review.dashboard || !review.scan) void review.request('scan');
              }
            }}
          />
          {review.dashboard && (
            <Button
              size="sm"
              variant="secondary"
              label={t(review.overview ? 'Refresh' : 'Dashboard')}
              isDisabled={pending || disabled}
              onClick={() => {
                if (review.canLeave()) void review.request('dashboard');
              }}
            />
          )}
          {review.organizer && (
            <Button
              size="sm"
              variant="secondary"
              data-export-draft="true"
              label={t(review.draftView ? 'Back to Organize' : 'Export')}
              isDisabled={
                pending || (!review.draftView && (review.dirty || !review.rows.length || disabled))
              }
              onClick={() => review.setDraftView(review.draftView ? null : 'Export')}
            />
          )}
          {review.organizer && !review.draftView && (
            <Button
              size="sm"
              variant="secondary"
              label={t('Audit')}
              isDisabled={review.dirty || !review.rows.length || pending || disabled}
              onClick={() => review.setDraftView('Audit')}
            />
          )}
          {review.organizer && !review.draftView && (
            <Button
              size="sm"
              variant="secondary"
              label={t('Migrate')}
              isDisabled={review.dirty || !review.rows.length || pending || disabled}
              onClick={() => review.setDraftView('Migrate')}
            />
          )}
          {review.organizer && !review.draftView && (
            <Button
              size="sm"
              data-save-draft="true"
              label={t(review.dirty ? 'Save draft' : 'Saved')}
              isDisabled={!review.dirty || pending || disabled}
              onClick={() => void review.request('save-draft')}
            />
          )}
          {editing && (
            <Button
              size="sm"
              label={files ? t('Apply change') : t('Review change')}
              isDisabled={pending || disabled || !review.canReview}
              onClick={() => void review.request(files ? 'apply' : 'preview')}
            />
          )}
        </>
      ) : (
        <p>{t('Static hex colors and lengths · select a token to see its scope')}</p>
      )}
    </footer>
  );
}
