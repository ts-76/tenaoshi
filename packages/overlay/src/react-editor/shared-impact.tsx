import { useMessages } from './language.js';
import { useEffect, useState } from 'react';
import type { EditorSession } from './session.js';
import './shared-impact.css';

type Rule = { file: string; selector: string; media: string | null };
type Result = Awaited<ReturnType<EditorSession['classImpact']>>;

export function SharedImpact({ editor, rule }: { editor: EditorSession; rule: Rule }) {
  return (
    <Impact
      key={JSON.stringify([rule.file, rule.selector, rule.media])}
      editor={editor}
      rule={rule}
    />
  );
}

function Impact({ editor, rule }: { editor: EditorSession; rule: Rule }) {
  const t = useMessages();

  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<Result>();
  const name =
    !/\.module\.(css|scss)$/i.test(rule.file) &&
    /^\.([a-zA-Z_-][\w-]{0,255})$/.exec(rule.selector)?.[1];
  useEffect(() => {
    if (!open || !name) return;
    const controller = new AbortController();
    void editor.classImpact(name, rule.media, controller.signal).then((data) => {
      if (!controller.signal.aborted) setResult(data);
    });
    return () => controller.abort();
  }, [editor, name, rule.media, open]);
  const live = result?.live;
  const scan = result?.scan;
  return (
    <details
      className="shared-impact"
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
        if (!event.currentTarget.open) setResult(undefined);
      }}
    >
      <summary>
        Check impact · {rule.selector} · {rule.media ?? 'Base'}
      </summary>
      <p>{rule.file}</p>
      {!name ? (
        <p>
          Unverified · Only simple global classes can be checked. Review this selector in source.
        </p>
      ) : !result ? (
        <p role="status">Checking preview and source…</p>
      ) : (
        <>
          <p>
            {live ? (
              <>
                Preview snapshot · {live.path.replace(/^\/__tenaoshi_proxy__(?=\/|$)/, '') || '/'} ·{' '}
                {live.width}px · {live.count} class {live.count === 1 ? 'match' : 'matches'}
                {live.examples.length > 0 &&
                  ' (' +
                    live.examples.join(', ') +
                    (live.count > live.examples.length ? ', …' : '') +
                    ')'}
                {!live.active && ' · Media inactive'}
              </>
            ) : (
              'Preview unavailable'
            )}
          </p>
          <p>
            {scan ? (
              <>
                Source candidates · {scan.sites.length} literal JSX{' '}
                {scan.sites.length === 1 ? 'use' : 'uses'}
                {(scan.skipped > 0 || scan.limited) && (
                  <>
                    {' '}
                    · Partial scan · {scan.skipped} skipped {scan.limited && '· scan limit reached'}
                  </>
                )}
              </>
            ) : (
              'Source scan unavailable'
            )}
          </p>
          {scan && scan.sites.length > 0 && (
            <ul>
              {scan.sites.map((site, index) => (
                <li key={index}>
                  {site.file}:{site.line}
                </li>
              ))}
            </ul>
          )}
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
