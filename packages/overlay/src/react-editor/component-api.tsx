import type { ComponentDoc } from '@tenaoshi/token-discovery';
import { useMessages } from './language.js';

const labels = {
  'unknown-prop': 'Unknown prop',
  'missing-prop': 'Missing required prop',
  'invalid-variant': 'Unexpected variant value',
  'prop-name': 'Check prop spelling',
  'variant-name': 'Check variant spelling',
} as const;

export function ComponentApiPanel({ doc }: { doc: ComponentDoc }) {
  const t = useMessages();
  const api = doc.api;
  if (!api) return null;
  return (
    <details className="component-api">
      <summary>
        {t('Component API')} · {api.diagnostics.length}
        {api.limited && ' · ' + t('Partial scan')}
      </summary>
      <ul className="organize-list">
        {api.diagnostics.map((issue, i) => (
          <li key={i}>
            {t(labels[issue.kind])} ·{' '}
            <code>
              {issue.prop}
              {issue.value !== undefined && '=' + JSON.stringify(issue.value)}
              {issue.expected && ' → ' + issue.expected.join(' | ')}
            </code>
            <small>
              {issue.file}:{issue.line}:{issue.column}
            </small>
          </li>
        ))}
      </ul>
      <p>{t('Explicit uses')}</p>
      <ul className="organize-list">
        {api.props.map((p, i) => (
          <li key={i}>
            <code>{p.name}</code> · {p.uses}
            {p.required && ' · ' + t('Required prop')}
            {!!p.values.length && <small>{p.values.join(' | ')}</small>}
          </li>
        ))}
      </ul>
    </details>
  );
}
