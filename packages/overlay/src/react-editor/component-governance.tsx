import type { WorkspaceProps } from './design-workspace.js';
import { MigrationPlanner } from './migration-planner.js';
import { useMemo, useState } from 'react';
import {
  auditComponentRules,
  type TokenDashboard,
  type ComponentCatalog,
} from '@tenaoshi/token-discovery';
import { useMessages } from './language.js';
import { download } from './token-export.js';

const labels = {
  'component-name': 'Component name',
  'prop-name': 'Prop name',
  deprecated: 'Deprecated component',
  'forbidden-prop': 'Forbidden prop',
};
export function ComponentGovernance({
  catalog,
  summary,
  context,
}: {
  catalog: ComponentCatalog;
  summary: TokenDashboard;
  context: WorkspaceProps;
}) {
  const t = useMessages();
  const [text, setText] = useState(
    JSON.stringify(
      context.workspace?.plan.rules ?? {
        version: 1,
        pascalCase: true,
        camelCaseProps: true,
        deprecated: {},
        forbiddenProps: {},
      },
      null,
      2,
    ),
  );
  const report = useMemo(() => {
    try {
      return auditComponentRules(catalog, JSON.parse(text));
    } catch {
      return null;
    }
  }, [catalog, text]);
  return (
    <>
      <details className="component-governance">
        <summary>
          {t('Component rules')}
          {report && ' · ' + report.total}
        </summary>
        <textarea
          aria-label={t('Rules JSON')}
          maxLength={65536}
          spellCheck={false}
          rows={8}
          style={{ width: '100%', boxSizing: 'border-box' }}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        {!report ? (
          <p role="alert">{t('Invalid component rules.')}</p>
        ) : (
          <>
            <button
              type="button"
              onClick={() =>
                download({ name: 'component-rules.json', content: text.trim() + '\n' })
              }
            >
              {t('Download rules')}
            </button>
            {report.limited && <p>{t('Partial scan')}</p>}
            {!!report.partialApis && <p>{t('Partial APIs · {0}', report.partialApis)}</p>}
            {report.total > report.findings.length && (
              <p>{t('Showing {0} of {1} findings', report.findings.length, report.total)}</p>
            )}
            <ul className="organize-list">
              {report.findings.map((f, i) => (
                <li key={i}>
                  {t(labels[f.rule])} ·{' '}
                  <code>
                    {f.component}
                    {f.prop && '.' + f.prop}
                    {f.replacement && ' → ' + f.replacement}
                  </code>
                  <small>
                    {f.file}:{f.line}:{f.column}
                  </small>
                </li>
              ))}
            </ul>
          </>
        )}
      </details>
      <MigrationPlanner
        context={context}
        restoreRules={setText}
        catalog={catalog}
        summary={summary}
        text={text}
      />
    </>
  );
}
