import {
  compositionFile,
  compositionContent,
  compositionHtml,
  restoreComposition,
  maxCompositionBytes,
} from './playground-files.js';
import { Composition, PlaygroundControls } from './playground-composition.js';
import { category, playground, sampleStyles, type PlaygroundItem } from './playground.js';
import type { WorkspaceProps } from './design-workspace.js';
import { VisualRegressionReview } from './visual-regression-review.js';
import { ComponentGraph } from './component-graph.js';
import { ComponentStandardization } from './component-standardization.js';
import { ComponentGovernance } from './component-governance.js';
import { ComponentApiPanel } from './component-api.js';
import { AdoptionSummary, ComponentAdoptionPanel } from './component-adoption.js';
import { storybookFile } from '@tenaoshi/token-discovery';
import type { EditorSession } from './session.js';
import {
  useImperativeHandle,
  useRef,
  type Ref,
  useEffect,
  useState,
  type CSSProperties,
} from 'react';
import type { ComponentCatalog, ComponentDoc, TokenDashboard } from '@tenaoshi/token-discovery';
import type { EditorConfig } from '../editor-html.js';
import { download } from './token-export.js';
import { detailError, useMessages } from './language.js';

type Graph = NonNullable<TokenDashboard['audit']>['graph'];
type Result = ComponentCatalog & {
  workspace: WorkspaceProps['workspace'];
  markdown: string;
  snapshot: string;
};
export function ComponentExplorer({
  compositionGuard,
  pending,
  done,
  expanded = false,
  editor,
  config,
  graph,
  summary,
  revision,
}: {
  compositionGuard: Ref<() => boolean>;
  pending: (busy: boolean) => void;
  done: () => void;
  expanded?: boolean;
  editor: EditorSession;
  config: EditorConfig;
  graph: Graph;
  summary: TokenDashboard;
  revision: string;
}) {
  const t = useMessages();
  const [items, setItems] = useState<PlaygroundItem[]>([]);
  const [active, setActive] = useState(0);
  const [stacked, stack] = useState(false);
  const [fileError, setFileError] = useState(false);
  const [reading, setReading] = useState(false);
  const [night, setNight] = useState(false);
  const [catalog, setCatalog] = useState<Result>();
  const [opened, setOpened] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [selection, setSelection] = useState('');
  async function load() {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(config.annotationsUrl!, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'component-catalog' }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error);
      setCatalog(data);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }
  const state = { items, active, dark: night, stacked };
  const saved = useRef<string | null>(null);
  const canDiscard = () =>
    !items.length ||
    (saved.current !== null && saved.current === compositionContent(state)) ||
    window.confirm(t('Discard unsaved composition changes?'));
  useImperativeHandle(compositionGuard, () => canDiscard);
  async function restore(file: File) {
    if (!catalog) return;
    setReading(true);
    pending(true);
    try {
      if (file.size > maxCompositionBytes) throw Error();
      const next = restoreComposition(await file.text(), catalog.components, graph);
      if (!canDiscard()) return;
      saved.current = compositionContent(next);
      setItems(next.items);
      setActive(next.active);
      setNight(next.dark);
      stack(next.stacked);
      setFileError(false);
    } catch {
      setFileError(true);
    } finally {
      setReading(false);
      pending(false);
    }
  }
  const list =
    catalog?.components.filter(
      (doc) =>
        (doc.name + ' ' + doc.file).toLowerCase().includes(search.toLowerCase()) &&
        (filter === 'all' ||
          (filter === 'unused' && !doc.uses.length) ||
          (filter === 'candidates' && !!doc.adoption?.candidates.length) ||
          (filter === 'duplicates' && !!doc.duplicates.length)),
    ) ?? [];
  const key = (doc: ComponentDoc) => doc.name + ' · ' + doc.file;
  const current = list.find((doc) => key(doc) === selection) ?? list[0];
  return (
    <details
      open={expanded || undefined}
      className="token-history component-explorer"
      onToggle={(event) => {
        setOpened(event.currentTarget.open);
        if (event.currentTarget.open && !catalog && !loading) void load();
      }}
    >
      <summary>
        {t('Component catalog')}
        {catalog && ' · ' + catalog.components.length}
      </summary>
      {loading && <p role="status">{t('Reading source…')}</p>}
      {error && <p role="alert">{detailError(error)}</p>}
      {catalog && (
        <>
          {(catalog.limited || catalog.skipped > 0) && (
            <p>
              {t('Partial scan')} · {catalog.skipped}
            </p>
          )}
          <button
            type="button"
            onClick={() => download({ name: 'components.md', content: catalog.markdown })}
          >
            {t('Download component documentation')}
          </button>
          <AdoptionSummary catalog={catalog} />
          <VisualRegressionReview />
          <ComponentStandardization
            catalog={catalog}
            config={config}
            snapshot={catalog.snapshot}
            pending={pending}
            done={() => {
              if (canDiscard()) done();
            }}
          />
          <ComponentGovernance
            catalog={catalog}
            summary={summary}
            context={{ config, revision, snapshot: catalog.snapshot, workspace: catalog.workspace }}
          />
          <label>
            {t('Find a component')}
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <label>
            {t('Usage filter')}
            <select
              aria-label={t('Usage filter')}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">{t('All components')}</option>
              <option value="unused">{t('No template references found')}</option>
              <option value="candidates">{t('With replacement candidates')}</option>
              <option value="duplicates">{t('Identical function bodies')}</option>
            </select>
          </label>
          <div className="organize-tools">
            <label>
              {t('Restore composition')}
              <input
                type="file"
                accept=".json"
                disabled={reading}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void restore(file);
                }}
              />
            </label>
            <button
              type="button"
              disabled={reading}
              onClick={() => {
                try {
                  const file = compositionFile(state, catalog.components, graph);
                  download(file);
                  saved.current = file.content;
                  setFileError(false);
                } catch {
                  setFileError(true);
                }
              }}
            >
              {t('Save composition')}
            </button>
            <button
              type="button"
              disabled={reading || !items.length}
              onClick={() => download(compositionHtml(state, graph))}
            >
              {t('Export composition HTML')}
            </button>
          </div>
          {fileError && (
            <p role="alert">
              {t('Check the composition file, component names, props and tokens. Maximum 512 KiB.')}
            </p>
          )}
          {!!items.length && (
            <Composition
              graph={graph}
              items={items}
              setItems={setItems}
              active={active}
              setActive={setActive}
              dark={night}
              setDark={setNight}
              stacked={stacked}
              stack={stack}
            />
          )}
          {current ? (
            <>
              <label>
                {t('Component')} · {list.length}
                <select
                  aria-label={t('Component definition')}
                  value={key(current)}
                  onChange={(e) => setSelection(e.target.value)}
                >
                  {list.map((doc) => (
                    <option key={key(doc)}>{key(doc)}</option>
                  ))}
                </select>
              </label>
              <ComponentGraph
                catalog={catalog}
                doc={current}
                navigate={(doc) => {
                  setSearch('');
                  setFilter('all');
                  setSelection(key(doc));
                }}
              />
              <ComponentApiPanel doc={current} />
              <ComponentAdoptionPanel
                config={config}
                pending={pending}
                done={() => {
                  if (canDiscard()) done();
                }}
                snapshot={catalog.snapshot}
                key={'adoption:' + key(current)}
                doc={current}
              />
              {opened && (
                <ComponentSample
                  add={
                    items.length < 12
                      ? (item, dark) => {
                          if (!items.length) setNight(dark);
                          setItems([...items, item]);
                          setActive(items.length);
                        }
                      : undefined
                  }
                  editor={editor}
                  key={'preview:' + key(current)}
                  doc={current}
                  graph={graph}
                />
              )}
            </>
          ) : (
            <p>{t('No matching components.')}</p>
          )}
        </>
      )}
    </details>
  );
}

function ComponentSample({
  add,
  editor,
  doc,
  graph,
}: {
  editor: EditorSession;
  add?: (item: PlaygroundItem, dark: boolean) => void;
  doc: ComponentDoc;
  graph: Graph;
}) {
  const t = useMessages();
  const story = storybookFile(doc);
  const [live, setLive] = useState<boolean | 'matches'>(false);
  const [liveCount, setLiveCount] = useState<number | null>(null);
  const [labels, setLabels] = useState(new Map<string, string | null>());
  const [tokens, setTokens] = useState(new Map<string, string>());
  const [dark, setDark] = useState(false);
  const [text, setText] = useState(doc.name);
  const { controls, selected, matches, hasVariants, example, missing } = playground(doc, labels);
  const change = (name: string, value: string | null) => {
    if (live === 'matches') setLive(false);
    setLabels(new Map(labels).set(name, value));
  };
  const { style, properties, classes, mode } = sampleStyles(doc, graph, selected, tokens, dark);
  const values = JSON.stringify(style);
  const sources = JSON.stringify(
    (live === 'matches'
      ? matches.slice(0, 100)
      : [{ file: doc.file, ...(doc.root ?? doc) }, ...doc.uses.slice(0, 100)]
    ).map((s) => s.file + ':' + s.line + ':' + s.column),
  );
  useEffect(() => {
    if (!live) return;
    const controller = new AbortController();
    const targets = JSON.parse(sources);
    const styles = Object.fromEntries(
      Object.entries(JSON.parse(values)).map(([key, v]) => [
        key,
        typeof v === 'number' && !['fontWeight', 'lineHeight'].includes(key) ? v + 'px' : String(v),
      ]),
    );
    const timer = setTimeout(() => setLive(false), 5000);
    void editor.previewComponent(targets, styles, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setLiveCount(result.count);
      },
      () => {
        if (!controller.signal.aborted) setLiveCount(-1);
      },
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
      editor.clearTokenHighlights();
    };
  }, [live, values, sources, editor]);
  return (
    <section>
      <p>
        {doc.file}:{doc.line}:{doc.column}
      </p>
      {story && (
        <>
          <button type="button" onClick={() => download(story)}>
            {t('Download Storybook stories')}
          </button>
          <details>
            <summary>{story.name}</summary>
            <p>{t('Place beside the component and supply any additional required props.')}</p>
            <pre>{story.content}</pre>
          </details>
        </>
      )}
      <h3>Props</h3>
      <code>{doc.signature || '—'}</code>
      <details>
        <summary>
          {t('Template references')} · {doc.uses.length}
        </summary>
        {doc.uses.map((site, i) => (
          <p key={i}>
            {site.file}:{site.line}:{site.column}
          </p>
        ))}
        {!doc.uses.length && <p>{t('No template references found')}</p>}
      </details>
      {!!doc.duplicates.length && (
        <details>
          <summary>{t('Identical function bodies')}</summary>
          {doc.duplicates.map((s) => (
            <p key={s}>{s}</p>
          ))}
        </details>
      )}
      <h3>{t('Playground')}</h3>
      <button
        type="button"
        disabled={!add}
        onClick={() => add?.({ doc, labels, tokens, text }, dark)}
      >
        {add ? t('Add to composition') : t('Composition full · 12')}
      </button>
      <div className={live ? 'analysis-highlight' : undefined}>
        <button
          type="button"
          onClick={() => {
            setLiveCount(null);
            setLive(!live);
          }}
        >
          {t(live ? 'Stop preview' : 'Preview on current page')}
        </button>
        {live && (
          <span role="status">
            {liveCount === null
              ? t('Live preview')
              : liveCount < 0
                ? t('Preview unavailable')
                : t('Visible matches: {0} · 5 seconds', liveCount)}
          </span>
        )}
      </div>
      <div className="component-playground">
        <code aria-label={t('JSX example')}>{example}</code>
        {!!missing.length && <p>{t('Other required props · {0}', missing.join(', '))}</p>}
        <PlaygroundControls controls={controls} change={change} />
        {hasVariants && (
          <details>
            <summary>{t('Matching variant uses · {0}', matches.length)}</summary>
            {!!matches.length && !live && (
              <button
                type="button"
                onClick={() => {
                  setLiveCount(null);
                  setLive('matches');
                }}
              >
                {t('Preview matching uses')}
              </button>
            )}
            {matches.map((site, i) => (
              <p key={i}>
                {site.file}:{site.line}:{site.column}
              </p>
            ))}
          </details>
        )}
        <button
          type="button"
          onClick={() => {
            setLabels(new Map());
            setTokens(new Map());
            setDark(false);
            setText(doc.name);
            setLive(false);
          }}
        >
          {t('Reset playground')}
        </button>
      </div>
      {classes && (
        <p>
          className · <code>{classes}</code>
        </p>
      )}
      {[...properties].map((prop) => {
        const choices = graph.filter((row) => row.category === category(prop) && row[mode]);
        if (!choices.length) return null;
        return (
          <label key={prop}>
            {prop}
            <select
              aria-label={prop}
              value={tokens.get(prop) ?? ''}
              onChange={(e) => setTokens(new Map(tokens).set(prop, e.target.value))}
            >
              <option value="">{t('Original value')}</option>
              {choices.map((row) => (
                <option value={row.name} key={row.name}>
                  {row.name} · {row[mode]?.value}
                </option>
              ))}
            </select>
          </label>
        );
      })}
      {properties.size > 0 ? (
        <>
          <label>
            {t('Sample text')}
            <input maxLength={1024} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <label>
            <input type="checkbox" checked={dark} onChange={(e) => setDark(e.target.checked)} />
            {t('Dark')}
          </label>
          <div className="component-sample" data-dark={dark}>
            <span style={style as CSSProperties}>{text}</span>
          </div>
          <small>
            {t('Static style sample only. Project CSS and component code are not run.')}
          </small>
        </>
      ) : (
        <p>{t('No supported inline styles to preview.')}</p>
      )}
    </section>
  );
}
