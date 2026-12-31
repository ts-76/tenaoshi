import { diffProjects, type ProjectSnapshot } from '@tenaoshi/token-discovery';
import { useMessages } from './language.js';

const labels = {
  brand: 'Brand',
  policy: 'Governance rules',
  level: 'Token level',
  light: 'Light',
  dark: 'Dark',
  override: 'Dark override',
  merge: 'Merged values',
};

export function TokenDiff({
  before,
  after,
  expanded = false,
}: {
  before: ProjectSnapshot;
  after: ProjectSnapshot;
  expanded?: boolean;
}) {
  const t = useMessages();
  const changes = diffProjects(before, after);
  if (!changes.length)
    return expanded ? <p className="token-diff">{t('No design system changes')}</p> : null;
  const breaking = changes.filter((c) => c.breaking).length;
  return (
    <details className="token-diff" open={expanded}>
      <summary>
        {t('Design system diff')} · {changes.length} · {t('Breaking changes: {0}', breaking)}
      </summary>
      <div className="organize-list">
        {changes.map(({ brand, token, kind, fields, breaking }, index) => (
          <div data-breaking={breaking} key={index}>
            <strong>
              {breaking && <b>{t('Breaking change')} · </b>}
              {kind === 'active' ? t('Active brand') : brand}
              {token && (
                <>
                  {' '}
                  · <code>{token}</code>
                </>
              )}
            </strong>
            {fields.map(({ field, before, after }) => (
              <div key={field}>
                {t(labels[field])} · <code>{before ?? '∅'}</code> → <code>{after ?? '∅'}</code>
              </div>
            ))}
          </div>
        ))}
      </div>
    </details>
  );
}
