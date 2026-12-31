import { useEffect, useMemo, useState } from 'react';
import { camelToKebab, type DeclarationTrace } from '@tenaoshi/core';
import type { EditorSession } from './session.js';
import type { Selection } from './editor-model.js';
import {
  destinationReadOnly,
  matchesTraceRule,
  resolveStyleDestination,
  ruleKey,
  type DestinationContext,
} from './style-destinations.js';
import { kebabToCamel, previewLonghands, previewNames, rankDeclarations } from './style-cascade.js';
import { useMessages } from './language.js';

type TraceResult = {
  name: string;
  trace?: DeclarationTrace;
  rows: ReturnType<typeof rankDeclarations>;
};

export function useDeclarationTrace(
  editor: EditorSession,
  selection: Selection,
  context: DestinationContext,
  property: string,
  enabled: boolean,
) {
  const { state, width, matchedRules } = context;
  const {
    instanceId,
    inlineStyle,
    styles: { direction, writingMode },
  } = selection;
  useEffect(() => {
    if (!enabled) return;
    editor.watchStates(true);
    return () => editor.watchStates(false);
  }, [editor, enabled, instanceId]);
  const { liveStates } = selection;
  const request = useMemo(
    () =>
      enabled
        ? {
            liveStates,
            instanceId,
            property,
            direction,
            writingMode,
            state,
            width,
            inlineStyle,
            matchedRules,
          }
        : undefined,
    [
      enabled,
      liveStates,
      instanceId,
      property,
      direction,
      writingMode,
      state,
      width,
      inlineStyle,
      matchedRules,
    ],
  );
  const [result, setResult] = useState<{ request: typeof request; items: TraceResult[] }>();
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    let active = true;
    const { signal } = controller;
    void Promise.all(
      previewLonghands(request.property).map(async (name) => {
        const trace = await editor
          .declarationTrace(request.instanceId, previewNames(name, request), request.state, signal)
          .catch(() => undefined);
        return { name, trace, rows: trace ? rankDeclarations(trace) : [] };
      }),
    ).then((items) => {
      if (active) setResult({ request, items });
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [editor, request]);
  return request && result?.request === request ? result.items : undefined;
}

export function traceSource(items: TraceResult[]) {
  const winners = items.map((item) => item.rows.find((entry) => entry.status === 'Applied')?.row);
  const first = winners[0];
  if (winners.some((w) => !w)) return;
  if (first && winners.every((w) => w && ruleKey(w) === ruleKey(first)))
    return first.inline ? 'inline' : first;
  return 'mixed';
}

export function DeclarationList({
  item,
  selection,
  context,
  inline,
}: {
  item: TraceResult;
  selection: Selection;
  context: DestinationContext;
  inline?: Record<string, string>;
}) {
  const t = useMessages();
  const { state } = context;
  const { name, trace, rows } = item;
  const resolved = state && resolveStyleDestination(context, kebabToCamel(name));
  if (!trace) return <p>{t('Unable to read declarations.')}</p>;
  return (
    <section className="declaration-trace" aria-label={t('CSS cascade') + ' · ' + name}>
      <strong>
        {t('CSS cascade')} · {name}
        {state ? ' · :' + state : ''}
      </strong>
      {state && <p>{t('Simulated state. Computed shows the live preview.')}</p>}
      {trace.incomplete ? (
        <p>{t('Some rules could not be read. Priority is unknown.')}</p>
      ) : rows.some((entry) => entry.status === 'Unknown') ? (
        <p>{t('Unresolved condition or selector. Priority is unknown.')}</p>
      ) : null}
      {!rows.length && !trace.incomplete && <p>{t('No matching declarations.')}</p>}
      <ol>
        {rows.map(({ row, status, reason, score, index }) => {
          const targets = context.rules.filter(({ rule }) => matchesTraceRule(rule, row));
          const target = targets.length === 1 ? targets[0] : undefined;
          const file = row.inline ? selection.source : target?.source.file || row.file;
          const editable = row.inline
            ? !!inline && Object.keys(inline).some((k) => camelToKebab(k) === row.property)
            : !row.readOnly &&
              target &&
              target.source.declarations[row.property] != null &&
              !destinationReadOnly(
                resolved?.kind === 'css' && resolved.destination === target
                  ? resolved
                  : { kind: 'css', destination: target },
                row.property,
                state,
              ) &&
              rows.filter((other) => ruleKey(other.row) === ruleKey(row)).length === 1;
          return (
            <li key={index} data-status={status}>
              <div>
                <strong>{t(status === 'Applied' ? 'Currently applied' : status)}</strong> ·{' '}
                {editable ? t('Editable') : t('Read-only')}
              </div>
              <code>
                {row.selector} · {row.property}: {row.value}
                {row.important ? ' !important' : ''}
              </code>
              <div title={file}>{file?.split(/[\\/]/).at(-1) || t('Runtime stylesheet')}</div>
              {row.conditions.length > 0 && <div>{row.conditions.join(' · ')}</div>}
              <div>
                #{index + 1}
                {score ? ' · ' + t('Specificity') + ' ' + score : ''}
                {reason ? ' · ' + t('Decided by {0}', t(reason)) : ''}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
