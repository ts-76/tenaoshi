import { DeclarationList, useDeclarationTrace, traceSource } from './declaration-trace.js';
import { externalWidthAllowed } from './dynamic-color.js';
import { useMessages } from './language.js';
import { SharedImpact, useClassImpact } from './shared-impact.js';
import {
  impactMessage,
  selectionSourceLocation,
  summarizeDestination,
} from './destination-summary.js';
import type { EditBlock } from './edit-recovery.js';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import {
  camelToKebab,
  styleStates,
  type InspectorRule,
  type StyleSources,
  type StyleState,
  type WatchTarget,
} from '@tenaoshi/core';
import type { FieldContext } from './inspector-fields.js';
import type { EditorSession } from './session.js';
import {
  layerPath,
  styleProperties,
  type StyleProperty,
  type CssDestination,
  type EditorSnapshot,
  type Selection,
} from './editor-model.js';
import {
  authoredInlineDeclarations,
  overlappingInlineDeclarations,
  equivalentProperties,
  inlineDeclarations,
  kebabToCamel,
  inlineOverrides,
  editIsOverridden,
  previewOrigin,
} from './style-cascade.js';
import {
  importantCssRule,
  type StyleDestination,
  newRuleKey,
  newRuleOptions,
  stylesheetLabel,
  unresolvedDestination,
  destinationReadOnly,
  resolveStyleDestination,
  ruleKey,
  propertyShorthands,
  stylexKey,
  stylexCondition,
  tailwindBreakpoint,
  tailwindScopeOptions,
  componentScope,
  type DestinationContext,
} from './style-destinations.js';
import { mixedStyleRoutes } from './mixed-styles.js';
import { InlineMigration } from './inline-migration.js';

export function inspectorSelectionKey(selection: Selection) {
  return selection.sharedInstances > 1
    ? selection.instanceId
    : selection.source.replace(/(:\d+:\d+):[a-f0-9]+$/i, '$1');
}

function formatRule(rule: InspectorRule) {
  return `${rule.selector} · ${rule.media ?? 'Base'} · ${rule.file.split(/[\\/]/).at(-1) || 'Runtime stylesheet'}`;
}

function editLabel(target?: StyleDestination) {
  if (!target) return 'Unavailable';
  switch (target.kind) {
    case 'css':
      return formatRule(target.destination.rule);
    case 'new-rule':
      return 'New · ' + formatRule({ ...target, media: target.media ?? null });
    case 'tailwind':
      return ['Tailwind', target.breakpoint ?? 'Base', target.state].filter(Boolean).join(' · ');
    case 'stylex':
      return [
        `StyleX · ${target.source.variable}.${target.source.key}`,
        target.condition.media ?? 'Base',
        target.condition.pseudo,
      ]
        .filter(Boolean)
        .join(' · ');
  }
}

function propertyWatchTarget(
  editor: EditorSession,
  selection: Selection,
  context: DestinationContext,
  property: StyleProperty,
  destination?: StyleDestination,
): WatchTarget | undefined {
  const css = destination?.kind === 'css' ? destination.destination : undefined;
  const key = camelToKebab(property);

  if (css) {
    const authored = [key, ...propertyShorthands(property)].find((name) =>
      Object.hasOwn(css.source.declarations, name),
    );
    // Every declaration in this rule shares its selector and media condition.
    const declaration = authored ?? Object.keys(css.source.declarations)[0];
    if (declaration)
      return {
        kind: 'css',
        file: css.source.file,
        selector: css.rule.selector,
        media: css.rule.media,
        property: declaration,
      };
  } else if (destination?.kind === 'tailwind' || destination?.kind === 'stylex') {
    const usage =
      destination.kind === 'tailwind'
        ? componentScope(tailwindScopeOptions(context.sources), context.tailwindScope).selected
            ?.usage
        : undefined;
    return editor.watchJsx(
      usage ? `${usage.file}:${usage.line}:${usage.column}` : selection.source,
    );
  }
}

function responsiveOverride(
  editor: EditorSession,
  context: DestinationContext,
  property: StyleProperty,
  access: NonNullable<FieldContext['styleAccess']>,
  moving: boolean,
  destination?: StyleDestination,
) {
  const css = destination?.kind === 'css' ? destination.destination : undefined;
  const key = camelToKebab(property);
  const base = css?.rule.media
    ? context.rules.find(
        ({ rule }) =>
          rule.file === css.rule.file && rule.selector === css.rule.selector && !rule.media,
      )
    : css;
  const value = css && editor.cssValues(css)[key];
  const canRemove =
    css?.rule.media &&
    css.rule.matchesViewport &&
    !context.state &&
    !moving &&
    !access.reason?.(property) &&
    css.source.declarations[key] != null &&
    value != null;
  const shared =
    canRemove && css?.rule.media && editor.sharedOverrideWidths(css.rule.media, context.width);
  return { base, value, canRemove, shared };
}

function describeOrigin(
  origin: ReturnType<typeof previewOrigin>,
  t: ReturnType<typeof useMessages>,
) {
  if (origin === 'inline') return t('Inline style');
  if (origin === 'mixed') return t('Mixed sources');
  return origin ? formatRule(origin) : t('Computed · source unknown');
}

function usePropertyDetails({
  editor,
  disabled,
  declarations,
  pending,
  selection,
  context,
  inline,
  access,
  property,
  setProperty,
  stagedMode,
  scopeRequest,
}: {
  editor: EditorSession;
  disabled: boolean;
  declarations?: Record<string, string>;
  pending: boolean;
  selection: Selection;
  context: DestinationContext;
  inline?: CSSStyleDeclaration;
  access: NonNullable<FieldContext['styleAccess']>;
  property: StyleProperty;
  setProperty(property: StyleProperty): void;
  stagedMode: boolean;
  scopeRequest?: string;
}) {
  const t = useMessages();

  const [open, setOpen] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);
  const impactDetails = useRef<HTMLDetailsElement>(null);
  const traces = useDeclarationTrace(
    editor,
    selection,
    context,
    camelToKebab(property),
    open && !pending,
  );
  const origin = traces
    ? traceSource(traces)
    : previewOrigin(context.matchedRules ?? [], inline, property, undefined, selection.styles);
  const summary = summarizeDestination(selection, context, property);
  const destination = summary?.target;
  const moving = context.inlineHas(property);
  const rule = destination?.kind === 'css' ? destination.destination.rule : undefined;
  const { impact, impactRule, impactScope } = usePropertyImpact(
    editor,
    summary,
    pending,
    scopeRequest,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const css = destination?.kind === 'css' ? destination.destination : undefined;
  const key = camelToKebab(property);
  const graphTarget = propertyWatchTarget(editor, selection, context, property, destination);
  const { base, value, canRemove, shared } = responsiveOverride(
    editor,
    context,
    property,
    access,
    moving,
    destination,
  );
  async function removeOverride() {
    setSaving(true);
    setError('');
    try {
      await editor.removeResponsiveOverride(selection, context, property);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  }
  function explain() {
    const reason = access.reason?.(property);
    if (reason) return reason;
    if (!destination) return 'Choose an editable stylesheet in Edit in.';
    if (rule?.media && !rule.matchesViewport && !rule.matchesMedia)
      return 'This rule is inactive at this width. Switch viewport or choose Auto in Edit in.';
    if (moving)
      return 'Inline styles take precedence over normal CSS. Use Move inline styles to review the migration before editing.';
    if (traces && !origin) return;
    return access.warning?.(property);
  }
  const note = explain();
  const stagedBlock =
    note === 'Use Instant to edit layers that share this source.' ? note : undefined;
  const source = describeOrigin(origin, t);
  return {
    editor,
    disabled,
    declarations,
    pending,
    selection,
    context,
    property,
    setProperty,
    stagedMode,
    t,
    open,
    setOpen,
    details,
    impactDetails,
    traces,
    summary,
    destination,
    impactRule,
    impact,
    impactScope,
    saving,
    error,
    css,
    key,
    graphTarget,
    base,
    value,
    canRemove,
    shared,
    removeOverride,
    note,
    stagedBlock,
    source,
  };
}

// The full path stays in the title. The file and its folder identify it here.
function shortPath(file: string) {
  const parts = file.split(/[\\/]/);
  return parts.length > 2 ? '…/' + parts.slice(-2).join('/') : file;
}

function PropertyOverview({ model }: { model: ReturnType<typeof usePropertyDetails> }) {
  const {
    editor,
    pending,
    t,
    details,
    impactDetails,
    summary,
    destination,
    impactRule,
    impactScope,
    graphTarget,
    stagedBlock,
    source,
  } = model;
  return (
    <div className="property-overview" aria-label={t('Writeback destination')}>
      {pending ? (
        t('Reading styles…')
      ) : (
        <>
          <span>{t('Save to')}</span>
          <strong>
            {stagedBlock ? t(stagedBlock) : destination ? editLabel(destination) : t('Unavailable')}
          </strong>
          {summary?.file && (
            <>
              <span>{t('File')}</span>
              <strong title={summary.file}>
                {shortPath(summary.file)}
                {summary.line ? ':' + summary.line : ' · ' + t('Line unverified')}
              </strong>
            </>
          )}
          <span>{t('Source')}</span>
          <strong>{source}</strong>
          <span>{t('Impact')}</span>
          <strong>{t(impactMessage[impactScope])}</strong>
          {(impactRule || graphTarget) && (
            <div className="property-links">
              {impactRule && (
                <button
                  type="button"
                  className="property-scope"
                  onClick={() => {
                    if (details.current) details.current.open = true;
                    if (impactDetails.current) {
                      impactDetails.current.open = true;
                      impactDetails.current.querySelector('summary')?.focus();
                    }
                  }}
                >
                  {t('View uses')}
                </button>
              )}
              {graphTarget && (
                <button
                  type="button"
                  className="property-scope"
                  aria-controls="watch-ast"
                  onClick={() => editor.watchDependencies(graphTarget)}
                >
                  {t('View dependencies')}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function PropertyValues({ model }: { model: ReturnType<typeof usePropertyDetails> }) {
  const { t, selection, property, source, css, base, editor, key, value, destination } = model;
  return (
    <dl>
      <dt>{t('Computed')}</dt>
      <dd>{selection.styles[property] || 'Unavailable'}</dd>
      <dt>{t('Source')}</dt>
      <dd>{source}</dd>
      {css && (
        <>
          <dt>{t('Base rule')}</dt>
          <dd>{(base && editor.cssValues(base)[key]) ?? t('Not set')}</dd>
          {css.rule.media && (
            <>
              <dt>{t('Override')}</dt>
              <dd>{value ?? t('Not set')}</dd>
            </>
          )}
        </>
      )}
      <dt>{t('Save to')}</dt>
      <dd>{editLabel(destination)}</dd>
    </dl>
  );
}

function PropertyDetails(props: Parameters<typeof usePropertyDetails>[0]) {
  const model = usePropertyDetails(props);
  const {
    declarations,
    pending,
    selection,
    context,
    property,
    setProperty,
    t,
    open,
    setOpen,
    details,
    traces,
    error,
    key,
    note,
  } = model;
  return (
    <div className="property-destination">
      <PropertyOverview model={model} />
      <details
        ref={details}
        className="property-details"
        onToggle={(event) => setOpen(event.currentTarget.open)}
      >
        <summary>
          {t('Property details')} · {property === 'width' ? t('Width') : key}
        </summary>
        <div className="inspector-row">
          <span>{t('Property')}</span>
          <Selector
            label={t('Inspect property')}
            isLabelHidden
            size="sm"
            width="100%"
            value={property}
            options={styleProperties.map((value) => ({ value, label: camelToKebab(value) }))}
            onChange={(next) => {
              if (next) setProperty(next as StyleProperty);
            }}
          />
        </div>
        {pending ? (
          <p className="panel-message">{t('Reading styles…')}</p>
        ) : (
          <PropertyValues model={model} />
        )}
        {open && !pending && !traces && <p>{t('Reading styles…')}</p>}
        {traces?.map((item) => (
          <DeclarationList
            key={item.name}
            item={item}
            context={context}
            inline={declarations}
            selection={selection}
          />
        ))}
        <PropertyActions model={model} />
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
        {!pending && note && <p className="panel-message">{t(note)}</p>}
      </details>
    </div>
  );
}

const noRules: readonly CssDestination[] = [];
const noStylesheets: readonly string[] = [];
const cascadeKeywords = /^(inherit|initial|unset|revert|revert-layer)$/i;

type SourceOption = { value: string; label: string; disabled?: boolean };
type ScopeResult = {
  request: string;
  sources?: StyleSources;
  rules: CssDestination[];
  options: SourceOption[];
  matchedRules: InspectorRule[];
  mixedRoutes: NonNullable<DestinationContext['mixedRoutes']>;
  cascadeIncomplete?: boolean;
  stylesheets: string[];
  error?: string;
};

export function useStyleScope(editor: EditorSession, snapshot: EditorSnapshot, width: number) {
  const { selection, layers, previewPath, styleRulesRevision } = snapshot;
  const instance =
    selection &&
    snapshot.selectedIds.length === 1 &&
    snapshot.sourceReady &&
    snapshot.connection === 'ready'
      ? selection.instanceId
      : undefined;
  const layer = instance && JSON.stringify([instance, previewPath]);
  const ancestorClasses = useMemo(
    () => instance && layerPath(layers, instance)?.map((node) => node.className),
    [layers, instance],
  );
  const [stateChoice, setStateChoice] = useState<{ layer: string; value?: StyleState }>();
  const state = stateChoice?.layer === layer ? stateChoice?.value : undefined;
  // Keep previewStylesRevision out of the request key so style tag updates
  // refresh the cascade without disabling fields during a keyboard edit.
  const request =
    layer &&
    JSON.stringify([
      layer,
      selection?.source,
      width,
      styleRulesRevision,
      state,
      ancestorClasses,
      selection?.owners,
    ]);
  const [found, setFound] = useState<ScopeResult>();
  const [choice, setChoice] = useState<{ layer: string; value: string }>();

  const direction = selection?.styles.direction;
  const writingMode = selection?.styles.writingMode;
  const readSelection = useEffectEvent(() => selection);

  useEffect(() => {
    const selection = readSelection();
    if (!selection || !instance || !request) return;
    const controller = new AbortController();
    let active = true;
    const { signal } = controller;
    void (async () => {
      const [sourceResult, previewResult] = await Promise.allSettled([
        editor.readStyleSources(selection, signal),
        editor.styleRules(instance, signal),
      ]);
      if (!active) return;
      const sources = sourceResult.status === 'fulfilled' ? sourceResult.value : undefined;
      const preview = previewResult.status === 'fulfilled' ? previewResult.value : undefined;
      const reads = await editor.readAuthoredCssRules(preview?.rules ?? [], sources, width, signal);
      if (!active) return;
      const error =
        sourceResult.status === 'rejected'
          ? sourceResult.reason
          : previewResult.status === 'rejected'
            ? previewResult.reason
            : undefined;
      const rules = reads.flatMap((read) => (read.destination ? [read.destination] : []));
      const matchedRules = reads.map(({ rule }) => rule);
      const mixedRoutes = await mixedStyleRoutes(
        {
          preferred: 'auto',
          sources,
          state,
          width,
          rules,
          matchedRules,
          cascadeIncomplete: preview?.cascadeIncomplete,
        },
        { direction, writingMode },
        (names) => editor.declarationTrace(instance, names, state, signal),
      );
      if (!active) return;
      setFound({
        request,
        sources,
        rules,
        mixedRoutes,
        cascadeIncomplete: preview?.cascadeIncomplete,
        matchedRules,
        options: reads
          .filter((read) => !read.cascadeOnly)
          .map(({ rule, reason }) => ({
            value: ruleKey(rule),
            label: formatRule(rule) + (reason ? ' · ' + reason : ''),
            disabled: !!reason,
          })),
        stylesheets: preview?.stylesheets ?? [],
        error: error instanceof Error ? error.message : undefined,
      });
    })();
    return () => {
      active = false;
      controller.abort();
    };
  }, [
    editor,
    instance,
    request,
    width,
    state,
    snapshot.previewStylesRevision,
    direction,
    writingMode,
  ]);

  const result = found?.request === request ? found : undefined;
  const destinations = result?.rules ?? noRules;
  const sources = result?.sources;
  const preferred = choice?.layer === layer ? (choice?.value ?? 'auto') : 'auto';

  const choose = useCallback(
    (value: string) => {
      if (layer) setChoice({ layer, value });
    },
    [layer],
  );
  const chooseState = useCallback(
    (value?: StyleState) => {
      if (layer) setStateChoice({ layer, value });
    },
    [layer],
  );
  const chooseTailwindScope = useCallback(
    (value: string) => {
      if (layer && instance) {
        setChoice({ layer, value: 'tailwind' });
        editor.chooseComponentScope(instance, value);
      }
    },
    [editor, instance, layer],
  );
  const tailwindPreference = snapshot.componentScopeChoice?.value;
  const pending = !!layer && !result;
  return useMemo(() => {
    const options: SourceOption[] = [{ value: 'auto', label: 'Auto' }];
    if (sources?.tailwind.available) options.push({ value: 'tailwind', label: 'Tailwind classes' });
    for (const source of sources?.stylex ?? []) {
      const label = `StyleX · ${source.variable}.${source.key}`;
      options.push({
        value: stylexKey(source),
        disabled: !source.editable,
        label: source.editable ? label : label + ' · ' + (source.reason ?? 'Read-only'),
      });
    }
    options.push(...(result?.options ?? []));
    const context: DestinationContext = {
      preferred,
      width,
      state,
      sources,
      rules: destinations,
      matchedRules: result?.matchedRules,
      mixedRoutes: result?.mixedRoutes,
      cascadeIncomplete: result?.cascadeIncomplete,
      stylesheets: result?.stylesheets,
      inlineHas: () => false,
      cssHas: () => false,
    };
    options.push(...newRuleOptions(context));
    // The label names where a new property goes. Authored properties can have their own destinations.
    const auto = resolveStyleDestination({ ...context, preferred: 'auto' }, '');
    const active = resolveStyleDestination(context, '');
    const destination = active?.kind === 'css' ? active.destination : undefined;
    options[0].label =
      'Auto · ' +
      (auto?.kind === 'tailwind'
        ? 'Tailwind classes'
        : auto?.kind === 'stylex'
          ? `StyleX · ${auto.source.variable}.${auto.source.key}`
          : auto?.kind === 'css'
            ? formatRule(auto.destination.rule)
            : auto?.kind === 'new-rule'
              ? (newRuleOptions(context).find((option) => option.value === newRuleKey(auto.file))
                  ?.label ?? 'New class in ' + stylesheetLabel(auto.file))
              : 'Choose a source');
    const componentOptions = tailwindScopeOptions(sources).map((option) =>
      option.cvaTarget && !snapshot.stagedMode
        ? { ...option, reason: 'Choose Staged mode to review this shared cva edit.' }
        : option,
    );
    const resolvedScope = componentScope(componentOptions, tailwindPreference);
    const tailwindScope =
      resolvedScope.selected?.value ?? (componentOptions.length ? 'choose' : tailwindPreference);
    const breakpoint = tailwindBreakpoint(sources, width);
    const targetsTailwind =
      preferred === 'tailwind' || (preferred === 'auto' && sources?.tailwind.available);
    const scopeIssue =
      !targetsTailwind || pending
        ? undefined
        : componentOptions.length
          ? resolvedScope.reason
          : selection?.owners?.length || tailwindPreference
            ? 'The component scope could not be verified. Select the layer again.'
            : undefined;
    const stylex =
      preferred === 'auto'
        ? sources?.stylex
            .filter((source) => source.editable)
            .reduce<StyleSources['stylex'][number] | undefined>(
              (current, source) => (!current || source.order > current.order ? source : current),
              undefined,
            )
        : sources?.stylex.find((source) => stylexKey(source) === preferred);
    const media = stylex && stylexCondition(stylex, '', width, state).media;
    const target = targetsTailwind
      ? breakpoint
        ? `${breakpoint.name} ≥ ${breakpoint.minWidth}px`
        : 'Base'
      : (media ?? destination?.rule.media ?? 'Base');

    const activeOption = options.find((option) => option.value === preferred && !option.disabled);
    return {
      ...context,
      destinations,
      options,
      componentOptions,
      scopeIssue,
      selectedScope: resolvedScope.selected,
      tailwindScope,
      chooseTailwindScope,
      target,
      previewRules(styles: Partial<Record<StyleProperty, string>>, inlineStyle?: string) {
        if (state) return [];
        const previewContext: DestinationContext = {
          ...context,
          cssHas: editor.cssHas,
        };
        const groups = new Map<
          string,
          {
            file: string;
            selector: string;
            media: string | null;
            styles: Record<string, string>;
            targetOnly?: true;
            blockedBy?: { media: string; className?: string }[];
            stylexValues?: Record<string, string | number>;
          }
        >();
        for (const [property, value] of Object.entries(styles)) {
          const route = resolveStyleDestination(previewContext, property);
          if (!route || value === undefined || destinationReadOnly(route, property)) continue;
          const inline = inlineOverrides(inlineDeclarations(inlineStyle), camelToKebab(property));
          const rule = route.kind === 'css' ? route.destination.rule : undefined;
          const address = rule?.compiled ?? rule;
          const condition =
            route.kind === 'css'
              ? route.destination.rule.media
              : route.kind === 'stylex'
                ? route.condition.media
                : route.kind === 'new-rule'
                  ? route.media
                  : route.breakpoint && breakpoint
                    ? `(min-width: ${breakpoint.minWidth}px)`
                    : undefined;
          const media = address?.media ?? condition?.replace(/^@media\s+/, '') ?? null;
          const targetOnly = inline || !address;
          const file = targetOnly ? '' : address.file;
          const selector = targetOnly ? '' : address.selector;
          const blockedBy: { media: string; className?: string }[] = [];
          let stylexValue: string | number | undefined;
          if (route.kind === 'tailwind' && sources) {
            const breakpoints = new Map(
              sources.tailwind.breakpoints.map(({ name, minWidth }) => [name, minWidth]),
            );
            const activeWidth = route.breakpoint ? (breakpoints.get(route.breakpoint) ?? 0) : 0;
            for (const item of sources.tailwind.classes) {
              const minWidth =
                item.variants.length === 1 ? breakpoints.get(item.variants[0]) : undefined;
              if (
                minWidth !== undefined &&
                minWidth > activeWidth &&
                camelToKebab(item.property) === camelToKebab(property)
              )
                blockedBy.push({ media: `(min-width: ${minWidth}px)`, className: item.className });
            }
          } else if (route.kind === 'stylex') {
            const value = route.source.values.find(
              (item) => camelToKebab(item.property) === camelToKebab(property),
            );
            const authoredValue = route.condition.media
              ? value?.conditions[route.condition.media]
              : value?.value;
            if (!inline && (typeof authoredValue === 'string' || typeof authoredValue === 'number'))
              stylexValue = authoredValue;
            const conditions = Object.keys(value?.conditions ?? {});
            const index = route.condition.media ? conditions.indexOf(route.condition.media) : -1;
            for (const condition of conditions.slice(index + 1)) {
              if (condition.startsWith('@media ') && !/ > (?=[:@])/.test(condition))
                blockedBy.push({ media: condition.slice('@media '.length) });
            }
          }
          const key = JSON.stringify([file, selector, media, blockedBy]);
          const group = groups.get(key) ?? {
            file,
            selector,
            media,
            styles: {},
            ...(targetOnly && { targetOnly: true as const }),
            ...(blockedBy.length && { blockedBy }),
          };
          group.styles[
            route.kind === 'css' && route.declaration ? kebabToCamel(route.declaration) : property
          ] = value;
          if (stylexValue !== undefined) (group.stylexValues ??= {})[property] = stylexValue;
          groups.set(key, group);
        }
        return [...groups.values()];
      },
      chooseState,
      // Auto resolves each dimension on save. A Tailwind scope issue must not
      // prevent a gesture targeting authored CSS or StyleX.
      canvasReady: !!active && (preferred !== 'tailwind' || !scopeIssue),
      request,
      rules: destinations.map(({ rule }) => rule),
      stylesheets: result?.stylesheets ?? noStylesheets,
      choose,
      pending,
      destination,
      issue: result?.error ?? (!active && result ? unresolvedDestination(context) : undefined),
      ready:
        !!layer &&
        !pending &&
        !!activeOption &&
        !result?.error &&
        !(scopeIssue && preferred === 'tailwind'),
    };
  }, [
    width,
    destinations,
    sources,
    preferred,
    state,
    chooseState,
    choose,
    pending,
    result,
    layer,
    request,
    tailwindPreference,
    editor.cssHas,
    snapshot.stagedMode,
    selection?.owners?.length,
    chooseTailwindScope,
  ]);
}

export type StyleScope = ReturnType<typeof useStyleScope>;

export function useInspectorDeclarations(
  editor: EditorSession,
  selection: Selection | null,
  ready: boolean,
  scope: StyleScope,
) {
  const [inline, setInline] = useState<{
    key: string;
    declarations: Record<string, string>;
    textEditable?: boolean;
  }>();
  const [generation, refreshInline] = useState(0);
  const instance = selection?.instanceId;
  const source = selection?.source;
  const previewDigest = selection?.previewDigest;
  const selectionKey = selection && inspectorSelectionKey(selection);
  const [inspected, setInspected] = useState<{ selectionKey: string; property: StyleProperty }>();
  const inspectedProperty =
    inspected?.selectionKey === selectionKey ? (inspected?.property ?? 'width') : 'width';
  const inspectProperty = (property: StyleProperty) => {
    if (selectionKey) setInspected({ selectionKey, property });
  };

  const readSelectedInlineStyles = useEffectEvent(() =>
    selection ? editor.readInlineStyles(selection) : undefined,
  );

  useEffect(() => {
    let current = true;
    if (selectionKey && ready)
      void readSelectedInlineStyles()
        ?.then((value) => {
          if (current) setInline({ ...value, key: selectionKey });
        })
        .catch(() => {
          if (current) setInline(undefined);
        });
    return () => {
      current = false;
    };
  }, [editor, instance, source, previewDigest, selectionKey, ready, generation, scope.request]);

  const draftInline = selection ? editor.inlineValues(selection) : {};
  const inlineSource = inline?.key === selectionKey ? inline : undefined;
  const authored = { ...inlineSource?.declarations, ...draftInline };
  const inlineRules = authoredInlineDeclarations(authored, selection?.inlineStyle);
  const inlineCss = useMemo(
    () => inlineDeclarations(selection?.inlineStyle),
    [selection?.inlineStyle],
  );
  const cssDrafts = scope.destinations.map((destination) => {
    const values = editor.cssValues(destination);
    const inline = inlineDeclarations(
      Object.entries(values)
        .flatMap(([property, value]) => (value == null ? [] : [property + ':' + value]))
        .join(';'),
    );
    return [destination, { values, inline }] as const;
  });
  const cssRules = new Map(cssDrafts);
  const destinationContext: DestinationContext = {
    preferred: scope.preferred,
    tailwindScope: scope.tailwindScope,
    width: scope.width,
    state: scope.state,
    sources: scope.sources,
    rules: scope.destinations,
    matchedRules: scope.matchedRules,
    mixedRoutes: scope.mixedRoutes,
    cascadeIncomplete: scope.cascadeIncomplete,
    stylesheets: scope.stylesheets,
    inlineHas(property) {
      if (Object.hasOwn(authored, property)) return authored[property] != null;
      // A shorthand can migrate an individual inline side even when its computed
      // shorthand value is empty. Match the declarations moved by destinationEdits.
      if (inlineRules.length && overlappingInlineDeclarations(inlineRules, [property]).length)
        return true;
      return equivalentProperties(camelToKebab(property)).some((name) =>
        inlineOverrides(inlineCss, name),
      );
    },
    inlineImportant(property) {
      const key = camelToKebab(property);
      return authored[property] !== null && inlineOverrides(inlineCss, key, [key]);
    },
    cssHas(destination, property) {
      const rule = cssRules.get(destination);
      return equivalentProperties(property).some(
        (name) => rule?.values[name] != null || inlineOverrides(rule?.inline, name),
      );
    },
    tailwindValues: selection
      ? (breakpoint, state) =>
          editor.stagedTailwindValues(
            selection,
            breakpoint,
            state,
            scope.sources,
            scope.tailwindScope,
          )
      : undefined,
    stylexValues: selection
      ? (destination) => editor.stagedStylexValues(selection, destination)
      : undefined,
  };
  return {
    refreshInline,
    inspectedProperty,
    inspectProperty,
    inlineSource,
    authored,
    inlineCss,
    cssRules,
    destinationContext,
  };
}

function TailwindScopeControl({
  scope,
  selection,
  disabled,
  scopeControl,
}: {
  scope: StyleScope;
  selection: Selection;
  disabled: boolean;
  scopeControl: React.RefObject<HTMLDivElement | null>;
}) {
  const t = useMessages();
  const available = scope.preferred === 'tailwind' || scope.preferred === 'auto';
  return (
    <>
      {available && scope.componentOptions.length > 0 && (
        <div ref={scopeControl} className="inspector-row">
          <span>{t('Scope')}</span>
          <Selector
            label="Tailwind edit scope"
            isLabelHidden
            width="100%"
            size="sm"
            value={scope.tailwindScope}
            options={[
              ...(!scope.selectedScope
                ? [{ value: 'choose', label: 'Choose scope…', disabled: true }]
                : []),
              ...scope.componentOptions.map(({ value, label, reason, usage, variant }) => ({
                value,
                label:
                  (usage ? 'Usage' : variant ? 'Variant' : 'Definition') +
                  ' · ' +
                  label +
                  (reason ? ' · ' + reason : ''),
                disabled: !!reason,
              })),
            ]}
            onChange={(next) => {
              if (next) scope.chooseTailwindScope(next);
            }}
            isDisabled={disabled}
          />
        </div>
      )}
      {scope.scopeIssue && (
        <p className="field-error" role="alert">
          {scope.scopeIssue}
        </p>
      )}
      {available && scope.selectedScope && (
        <div className="panel-message" role="status">
          {scope.preferred === 'auto' && 'Tailwind only. '}
          {scope.selectedScope.usage
            ? `Edits the JSX call at ${scope.selectedScope.usage.file.split(/[\\/]/).at(-1)}:${scope.selectedScope.usage.line}:${scope.selectedScope.usage.column}, including repeated renders of that call.`
            : scope.selectedScope.variant
              ? `Changes every use of ${scope.selectedScope.variant.definition} with ${scope.selectedScope.variant.group}="${scope.selectedScope.variant.option}".`
              : `Edits the shared definition at ${selection.source
                  .split(/[\\/]/)
                  .at(-1)
                  ?.replace(/:[a-f0-9]{8,}$/i, '')}. All uses can change.`}
        </div>
      )}
      {available &&
        scope.sources?.editScopes &&
        !scope.sources.editScopes.variants.length &&
        scope.sources.tailwind.classes.some((item) => item.origin === 'cva-variant') && (
          <p className="panel-message">
            Variant unavailable. No unique active CVA class string could be verified.
          </p>
        )}
    </>
  );
}

export function useInspectorSource(
  editor: EditorSession,
  selection: Selection | null,
  ready: boolean,
  disabled: boolean,
  stagedMode: boolean,
  scope: StyleScope,
) {
  const t = useMessages();

  const {
    refreshInline,
    inspectedProperty,
    inspectProperty,
    inlineSource,
    authored,
    inlineCss,
    cssRules,
    destinationContext,
  } = useInspectorDeclarations(editor, selection, ready, scope);
  const sourceKey = JSON.stringify([
    scope.preferred,
    scope.tailwindScope,
    scope.state,
    scope.width,
  ]);
  const currentSourceKey = useRef<string | null>(null);
  useLayoutEffect(() => {
    currentSourceKey.current = sourceKey;
    return () => {
      currentSourceKey.current = null;
    };
  }, [sourceKey]);
  const editIn = useRef<HTMLDivElement>(null);
  const scopeControl = useRef<HTMLDivElement>(null);
  const resolve = (property: string) => resolveStyleDestination(destinationContext, property);
  const sharedDraft = stagedMode && (selection?.sharedInstances ?? 0) !== 1;
  const stagedReason = (property: string) =>
    sharedDraft && (!scope.sources?.editScopes || resolve(property)?.kind !== 'tailwind')
      ? 'Use Instant to edit layers that share this source.'
      : undefined;
  const scoped = scope.preferred !== 'auto' || !!scope.destination?.rule.media;
  function editBlock(property: StyleProperty): EditBlock | undefined {
    if (!selection || !ready || scope.pending) return;
    const destination = resolve(property);
    const summary = summarizeDestination(selection, destinationContext, property);
    const source =
      summary?.file && summary.line
        ? { file: summary.file, line: summary.line }
        : selectionSourceLocation(selection);
    if (destination?.kind === 'tailwind' && scope.scopeIssue) {
      return scope.componentOptions.length
        ? {
            kind: 'scope',
            message: scope.scopeIssue,
            recovery: {
              label: 'Choose component scope',
              run: () =>
                scopeControl.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus(),
            },
          }
        : {
            kind: 'stale',
            message: scope.scopeIssue,
            recovery: {
              label: 'Recheck selected source',
              run: editor.recheckSelectedSource,
            },
          };
    }
    const shared = stagedReason(property);
    if (shared)
      return {
        kind: 'shared',
        message: shared,
        source,
        ...(!editor.getSnapshot().hasDraft && {
          recovery: { label: 'Switch to Instant', run: () => editor.staged.setMode('instant') },
        }),
      };
    const restriction = scope.sources?.capabilities?.blocked.style;
    if (restriction && !externalWidthAllowed(destinationContext, property))
      return { kind: 'shared', message: t(restriction), source };
    if (!destination)
      return {
        kind: 'scope',
        message: unresolvedDestination(destinationContext, property),
        source,
        recovery: {
          label: 'Choose editing source',
          run: () => editIn.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus(),
        },
      };
    const message = destinationReadOnly(destination, property, scope.state);
    if (!message) return;
    const dynamic =
      destination.kind === 'stylex' ||
      /^(?:Sass variable|Sass function|Sass interpolation)/.test(message);
    return { kind: dynamic ? 'dynamic' : 'read-only', message, source, draft: dynamic && !!source };
  }
  const styleAccess: FieldContext['styleAccess'] = selection
    ? {
        scoped,
        recovery(property) {
          const destination = resolve(property);
          if (!scope.ready || !destination) return;
          const files = new Map<string, string>();
          if (destination.kind === 'css') {
            files.set(destination.destination.source.file, destination.destination.source.digest);
          } else if (destination.kind === 'new-rule') {
            const digest =
              scope.sources?.stylesheets.find(({ file }) => file === destination.file)?.digest ??
              editor.sourceDigest(destination.file);
            if (!digest) return;
            files.set(destination.file, digest);
          } else if (destination.kind === 'tailwind') {
            for (const usage of scope.sources?.editScopes?.usages ?? [])
              if (usage.expectedDigest) files.set(usage.file, usage.expectedDigest);
          }
          const identity =
            destination.kind === 'css'
              ? ruleKey(destination.destination.rule)
              : destination.kind === 'stylex'
                ? [destination.source.variable, destination.source.key]
                : destination.kind === 'new-rule'
                  ? [destination.file, destination.selector, destination.media]
                  : [destination.breakpoint, destination.state];
          return {
            scope: JSON.stringify([sourceKey, destination.kind, identity]),
            revisions: [...files].map(([file, digest]) => ({ file, digest })),
          };
        },
        inspect: inspectProperty,
        block: editBlock,
        reason(property) {
          return editBlock(property)?.message;
        },
        warning(property) {
          // Saving moves an inline value first, and that path runs its own cascade check.
          if (destinationContext.inlineHas(property)) return;
          return editIsOverridden(
            destinationContext,
            resolve(property),
            inlineCss,
            property,
            selection.styles,
          )
            ? 'A higher-priority rule overrides this edit. Choose the source rule in Edit in.'
            : undefined;
        },
        read(property) {
          const destination = resolve(property);
          const exact = authored[property] ?? authored[camelToKebab(property)];
          if (
            !scope.state &&
            exact != null &&
            (destinationContext.inlineImportant?.(property) ||
              !importantCssRule(destinationContext, property))
          )
            return exact;
          if (destination?.kind === 'new-rule')
            return (
              editor.newRuleValues(selection, destination)[camelToKebab(property)] ?? undefined
            );
          if (destination?.kind === 'css') {
            const css = destination.destination;
            const key = camelToKebab(property);
            const value = cssRules.get(css)?.values[key];
            if (
              css.source.readOnly?.[key] ||
              (value === css.source.declarations[key] &&
                inlineOverrides(inlineCss, key, css.source.important))
            )
              return undefined;
            // A stored cascade keyword is already resolved in the preview. Keep a staged change visible until Apply.
            if (value === css.source.declarations[key] && cascadeKeywords.test(value ?? ''))
              return undefined;
            if (
              value == null &&
              !scope.state &&
              (property === 'width' || property === 'height') &&
              !selection.sizing[property]
            ) {
              const origin = previewOrigin(
                scope.matchedRules ?? [],
                inlineCss,
                property,
                undefined,
                selection.styles,
              );
              if (origin && typeof origin !== 'string') {
                const active = scope.destinations.find(
                  (item) => ruleKey(item.rule) === ruleKey(origin),
                );
                const fallback = active?.source.declarations[key];
                if (fallback && !cascadeKeywords.test(fallback)) return fallback;
              }
            }
            return value ?? undefined;
          }
          if (destination?.kind === 'tailwind')
            return editor.stagedTailwindValues(
              selection,
              destination.breakpoint,
              destination.state,
              scope.sources,
              scope.tailwindScope,
            )[property];
          if (destination?.kind === 'stylex')
            return editor.stagedStylexValues(selection, destination)[property] ?? undefined;
        },
        async write(property, value) {
          await styleAccess?.writeMany?.({ [property]: value });
        },
        async writeMany(styles) {
          if (!scope.ready) throw new Error('Wait for Properties to read the editing source.');
          await editor.writeDestinationStyles(
            selection,
            destinationContext,
            styles,
            () => currentSourceKey.current === sourceKey,
          );
          if (!stagedMode) refreshInline((value) => value + 1);
        },
        canReset(property) {
          return (
            !sharedDraft &&
            scope.ready &&
            !scope.state &&
            (authored[property] ?? authored[camelToKebab(property)]) != null
          );
        },
        async reset(property) {
          if (!styleAccess?.canReset?.(property)) return;
          await editor.resetInlineStyle(selection, property);
          if (!stagedMode) refreshInline((value) => value + 1);
        },
      }
    : undefined;

  const sourceControl =
    ready && selection ? (
      <section className="inspector-section" aria-label={t('Style source')}>
        <div ref={editIn} className="inspector-row inspector-source-row">
          <span>
            {t('Edit in')} <small title={scope.target}>{scope.target}</small>
          </span>
          <Selector
            label={t('Edit styles in')}
            isLabelHidden
            width="100%"
            size="sm"
            value={scope.preferred}
            options={scope.options}
            onChange={(next) => {
              if (next) scope.choose(next);
            }}
            isDisabled={disabled}
            isLoading={scope.pending}
          />
        </div>
        <TailwindScopeControl
          scope={scope}
          selection={selection}
          disabled={disabled}
          scopeControl={scopeControl}
        />
        <div className="inspector-row">
          <span>{t('State')}</span>
          <Selector
            label={t('Style state')}
            isLabelHidden
            width="100%"
            size="sm"
            value={scope.state ?? 'default'}
            options={[
              { value: 'default', label: 'Default' },
              ...styleStates.map((value) => ({ value, label: value })),
            ]}
            onChange={(next) =>
              scope.chooseState(next && next !== 'default' ? (next as StyleState) : undefined)
            }
            isDisabled={disabled}
          />
        </div>
        {styleAccess && (
          <PropertyDetails
            editor={editor}
            disabled={disabled || !scope.ready}
            declarations={inlineSource?.declarations}
            pending={scope.pending}
            selection={selection}
            context={destinationContext}
            inline={inlineCss}
            access={styleAccess}
            property={inspectedProperty}
            setProperty={inspectProperty}
            stagedMode={stagedMode}
            scopeRequest={scope.request}
          />
        )}
        {scope.destination && (
          <p className="panel-message">
            {t(
              'CSS rule edits affect every matching element. Check impact by property in Details.',
            )}
            {stagedMode && t(' The canvas updates after Apply.')}
          </p>
        )}
        <InlineMigrationControl
          selection={selection}
          scope={scope}
          editor={editor}
          disabled={disabled}
          declarations={inlineSource?.declarations}
        />
        {scope.issue && (
          <p className="field-error" role="alert">
            {scope.issue}
          </p>
        )}
      </section>
    ) : null;

  return {
    styleAccess,
    sourceControl,
    sourcePending: !scope.ready,
    sourceKey,
    textEditable:
      (inlineSource?.textEditable === true || scope.sources?.capabilities?.scope === 'single') &&
      !scope.sources?.capabilities?.blocked.text,
  };
}

function PropertyActions({ model }: { model: ReturnType<typeof usePropertyDetails> }) {
  const {
    pending,
    css,
    editor,
    key,
    t,
    impactRule,
    impactDetails,
    impact,
    shared,
    canRemove,
    disabled,
    saving,
    removeOverride,
  } = model;
  return (
    <>
      {!pending && css && (
        <button
          type="button"
          className="property-scope"
          onClick={() =>
            editor.watchCss({
              kind: 'css',
              file: css.source.file,
              selector: css.rule.selector,
              media: css.rule.media,
              property: key,
            })
          }
        >
          {t('Watch CSS declaration')}
        </button>
      )}
      {!pending && impactRule && (
        <SharedImpact
          editor={editor}
          rule={impactRule}
          detailsRef={impactDetails}
          preloaded={impact}
        />
      )}
      {!pending && shared && (
        <p className="panel-message">
          {t('Shared rule for {0}. Removal affects all matching widths.', shared)}
        </p>
      )}
      {!pending && canRemove && (
        <Button
          size="sm"
          variant="secondary"
          label={t(shared ? 'Remove shared {0} override…' : 'Remove {0} override', key)}
          isDisabled={disabled || saving}
          onClick={() => void removeOverride()}
        />
      )}
    </>
  );
}

function usePropertyImpact(
  editor: EditorSession,
  summary: ReturnType<typeof summarizeDestination>,
  pending: boolean,
  scopeRequest?: string,
) {
  const destination = summary?.target;
  const rule = destination?.kind === 'css' ? destination.destination.rule : undefined;
  // A new declaration can reuse an existing class without adding one to JSX.
  const impactRule =
    destination?.kind === 'new-rule' && !destination.className && !destination.module
      ? { file: destination.file, selector: destination.selector, media: destination.media ?? null }
      : rule;
  const impact = useClassImpact(editor, impactRule, !pending, scopeRequest);
  const impactScope =
    (impact.result?.live?.count ?? 0) > 1 || (impact.result?.scan?.sites.length ?? 0) > 1
      ? 'shared'
      : (summary?.scope ?? 'unverified');
  return { impact, impactRule, impactScope };
}

function InlineMigrationControl({
  selection,
  scope,
  editor,
  disabled,
  declarations,
}: {
  selection: Selection;
  scope: StyleScope;
  editor: EditorSession;
  disabled: boolean;
  declarations?: Record<string, string>;
}) {
  return (
    <>
      {' '}
      {(selection.inlineStyle || Object.keys(declarations ?? {}).length > 0) &&
        /\.[jt]sx?:\d+:\d+(?::[a-f0-9]+)?$/i.test(selection.source) && (
          <InlineMigration
            key={selection.instanceId}
            editor={editor}
            selection={selection}
            rules={scope.rules}
            stylesheets={scope.stylesheets}
            disabled={
              disabled ||
              scope.pending ||
              selection.sharedInstances !== 1 ||
              editor.getSnapshot().hasDraft
            }
          />
        )}
    </>
  );
}
