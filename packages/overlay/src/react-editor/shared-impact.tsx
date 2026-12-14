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
      ) : (
        <>
          <p>
            {live ? (
              <>
                {t('Preview snapshot')} ·{' '}
                {live.path.replace(/^\/__tenaoshi_proxy__(?=\/|$)/, '') || '/'} · {live.width}px ·{' '}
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
