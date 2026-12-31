import { textRows } from './review-rows.js';
import { useMessages } from './language.js';
import { useEffect, useState, useSyncExternalStore, type Ref } from 'react';
import type { EditorSession } from './session.js';
import './shared-impact.css';

type Rule = import('@tenaoshi/core').InspectorRule;
type Result = Awaited<ReturnType<EditorSession['classImpact']>>;

export function useClassImpact(
  editor: EditorSession,
  rule?: Rule,
  enabled = true,
  revision?: string,
) {
  const file = rule?.file.replaceAll('\\', '/');
  const index = rule?.componentStyle?.index;
  const scoped =
    file &&
    index !== undefined &&
    rule?.componentStyle?.file.replaceAll('\\', '/') === file &&
    rule.media === null;
  const current = useSyncExternalStore(
    editor.subscribe,
    () => {
      if (!scoped) return '';
      const s = editor.getSnapshot();
      return JSON.stringify([
        s.previewDocumentId,
        s.previewPath,
        s.previewStylesRevision,
        s.styleRulesRevision,
        s.history?.revision,
      ]);
    },
    () => '',
  );
  const name =
    rule && (scoped || !/\.(?:vue|svelte|astro|module\.(?:css|scss))$/i.test(rule.file))
      ? /^\.([a-zA-Z_-][\w-]{0,255})$/.exec(rule.selector)?.[1]
      : undefined;
  const media = rule?.media ?? null;
  const [generation, setGeneration] = useState(0);
  const key = JSON.stringify([file, index, current, name, media, revision, generation]);
  const [found, setFound] = useState<{ key: string; result: Result }>();
  useEffect(() => {
    if (!enabled || !name) return;
    const controller = new AbortController();
    void editor
      .classImpact(name, media, controller.signal, scoped ? { file, index } : undefined)
      .then((result) => {
        if (!controller.signal.aborted) setFound({ key, result });
      });
    return () => controller.abort();
  }, [editor, enabled, key, media, name, scoped, file, index]);
  return {
    name,
    result: enabled && found?.key === key ? found.result : undefined,
    refresh: () => setGeneration((value) => value + 1),
  };
}

export function SharedImpact({
  editor,
  rule,
  detailsRef,
  preloaded,
}: {
  editor: EditorSession;
  rule: Rule;
  detailsRef?: Ref<HTMLDetailsElement>;
  preloaded?: ReturnType<typeof useClassImpact>;
}) {
  return (
    <Impact
      key={JSON.stringify([rule.file, rule.selector, rule.media])}
      editor={editor}
      rule={rule}
      detailsRef={detailsRef}
      preloaded={preloaded}
    />
  );
}

function Impact({
  editor,
  rule,
  detailsRef,
  preloaded,
}: {
  editor: EditorSession;
  rule: Rule;
  detailsRef?: Ref<HTMLDetailsElement>;
  preloaded?: ReturnType<typeof useClassImpact>;
}) {
  const t = useMessages();

  const [open, setOpen] = useState(false);
  const queried = useClassImpact(editor, rule, open && !preloaded);
  const { name, result } = preloaded ?? queried;
  return (
    <details
      className="shared-impact"
      ref={detailsRef}
      onToggle={(event) => {
        const expanded = event.currentTarget.open;
        setOpen(expanded);
        // DOM-only changes need not invalidate the source revision used by the overview.
        if (expanded) preloaded?.refresh();
      }}
    >
      <summary>
        {t('Check impact')} · {rule.selector} · {rule.media ?? t('Base')}
      </summary>
      <p>{rule.file}</p>
      {!name ? (
        <p>
          {t(
            'Unverified · Only simple global classes can be checked. Review this selector in source.',
          )}
        </p>
      ) : !result ? (
        <p role="status">{t('Checking preview and source…')}</p>
      ) : rule.componentStyle ? (
        result.live ? (
          <>
            <PreviewImpact live={result.live} />
            <p>{t('Current component scope only. Other pages are unverified.')}</p>
          </>
        ) : (
          <p>{t('Unverified · Could not match the component stylesheet.')}</p>
        )
      ) : (
        <>
          <PreviewImpact live={result.live} />
          <SourceImpact scan={result.scan} />
          <p>
            {t(
              'Matches may be hidden or overridden. Other routes, states, dynamic classes and non-JSX sources are unverified. Reopen to refresh.',
            )}{' '}
          </p>
        </>
      )}
    </details>
  );
}

function PreviewImpact({ live }: { live: Result['live'] }) {
  const t = useMessages();
  return (
    <p>
      {live ? (
        <>
          {t('Preview snapshot')} · {live.path.replace(/^\/__tenaoshi_proxy__(?=\/|$)/, '') || '/'}{' '}
          · {live.width}px ·{' '}
          {t(live.count === 1 ? '{0} class match' : '{0} class matches', live.count)}
          {live.examples.length > 0 &&
            ' (' +
              live.examples.join(', ') +
              (live.count > live.examples.length ? ', …' : '') +
              ')'}
          {!live.active && ' · ' + t('Media inactive')}
        </>
      ) : (
        t('Preview unavailable')
      )}
    </p>
  );
}

function SourceImpact({ scan }: { scan: Result['scan'] }) {
  const t = useMessages();
  const locations = textRows((scan?.sites ?? []).map(({ file, line }) => file + ':' + line));
  return (
    <>
      {' '}
      <p>
        {scan ? (
          <>
            {t('Source candidates')} ·{' '}
            {t(
              scan.sites.length === 1 ? '{0} literal JSX use' : '{0} literal JSX uses',
              scan.sites.length,
            )}
            {(scan.skipped > 0 || scan.limited) && (
              <>
                {' '}
                · {t('Partial scan · {0} skipped', scan.skipped)}{' '}
                {scan.limited && t('· scan limit reached')}
              </>
            )}
          </>
        ) : (
          t('Source scan unavailable')
        )}
      </p>
      {locations.length > 0 && (
        <ul>
          {locations.map(({ key, text: location }) => (
            <li key={key}>{location}</li>
          ))}
        </ul>
      )}
    </>
  );
}
