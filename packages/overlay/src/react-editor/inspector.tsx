import { useMessages, notice, useLanguage } from './language.js';
import { lockReason } from './layer-protection.js';
import { Fragment, memo, startTransition, useActionState, useOptimistic, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { Selector } from '@astryxdesign/core/Selector';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { forbiddenFrameAncestor, sectioningTags, textTags } from '@tenaoshi/core';
import { Frame, Link, MousePointer2, Unlink } from 'lucide-react';
import type { EditorSession } from './session.js';
import { canInsert, layerPath, type EditorSnapshot } from './editor-model.js';
import { canReparentLayer } from './layer-reorder.js';
import { BatchInspector } from './inspector-batch.js';
import {
  MetricRow,
  StyleInput,
  StyleSelect,
  StyleWarning,
  inspectOnActivation,
  useStyleAction,
  usePropertyDraft,
  ValueRow,
  type FieldContext,
} from './inspector-fields.js';
import { FlexLayoutControls } from './inspector-layout.js';
import { inspectorSelectionKey, useInspectorSource, type StyleScope } from './inspector-source.js';
import { EditRecovery } from './edit-recovery.js';
import { selectionSourceLocation } from './destination-summary.js';
import {
  proportionalSize,
  sizeMode,
  sizeRatio,
  sizeStyles,
  type SizeAxis,
  type SizeMode,
} from './sizing.js';

type Snapshot = EditorSnapshot;

const paddingFields = [
  ['paddingTop', 'Top padding', 'T'],
  ['paddingRight', 'Right padding', 'R'],
  ['paddingBottom', 'Bottom padding', 'B'],
  ['paddingLeft', 'Left padding', 'L'],
] as const;
const marginFields = [
  ['marginTop', 'Top margin', 'T'],
  ['marginRight', 'Right margin', 'R'],
  ['marginBottom', 'Bottom margin', 'B'],
  ['marginLeft', 'Left margin', 'L'],
] as const;
const gapFields = [
  ['rowGap', 'Row gap', '↕'],
  ['columnGap', 'Column gap', '↔'],
] as const;
const insetFields = [
  ['left', 'X (left inset)', 'X'],
  ['top', 'Y (top inset)', 'Y'],
  ['right', 'Right inset', 'R'],
  ['bottom', 'Bottom inset', 'B'],
] as const;
const cornerFields = [
  ['borderTopLeftRadius', 'Top left radius', 'TL'],
  ['borderTopRightRadius', 'Top right radius', 'TR'],
  ['borderBottomLeftRadius', 'Bottom left radius', 'BL'],
  ['borderBottomRightRadius', 'Bottom right radius', 'BR'],
] as const;
const minSizeFields = [
  ['minWidth', 'Minimum width', 'W'],
  ['minHeight', 'Minimum height', 'H'],
] as const;
const maxSizeFields = [
  ['maxWidth', 'Maximum width', 'W'],
  ['maxHeight', 'Maximum height', 'H'],
] as const;

const displayOptions = [
  { value: 'block', label: 'Block' },
  { value: 'inline', label: 'Inline' },
  { value: 'inline-block', label: 'Inline block' },
  { value: 'flex', label: 'Flex' },
  { value: 'inline-flex', label: 'Inline flex' },
  { value: 'grid', label: 'Grid' },
  { value: 'inline-grid', label: 'Inline grid' },
];
const alignOptions = [
  { value: 'normal', label: 'Auto' },
  { value: 'start', label: 'Start' },
  { value: 'center', label: 'Center' },
  { value: 'end', label: 'End' },
  { value: 'stretch', label: 'Stretch' },
  { value: 'baseline', label: 'Baseline' },
];
const distributionOptions = [
  ...alignOptions.slice(0, 5),
  { value: 'space-between', label: 'Space between' },
  { value: 'space-around', label: 'Space around' },
  { value: 'space-evenly', label: 'Space evenly' },
];
const alignSelfOptions = [{ value: 'auto', label: 'Use parent' }, ...alignOptions.slice(1)];
const gridFlowOptions = [
  { value: 'row', label: 'Rows' },
  { value: 'column', label: 'Columns' },
  { value: 'dense', label: 'Rows, dense' },
  { value: 'column dense', label: 'Columns, dense' },
];
const positionOptions = [
  { value: 'static', label: 'In flow' },
  { value: 'relative', label: 'Relative' },
  { value: 'absolute', label: 'Absolute' },
  { value: 'fixed', label: 'Fixed' },
  { value: 'sticky', label: 'Sticky' },
];
const overflowOptions = [
  { value: 'visible', label: 'Visible' },
  { value: 'clip', label: 'Clip content' },
  { value: 'hidden', label: 'Hidden' },
  { value: 'auto', label: 'Scroll if needed' },
  { value: 'scroll', label: 'Scroll' },
];
const fontWeights = [
  'Thin',
  'Extra light',
  'Light',
  'Regular',
  'Medium',
  'Semibold',
  'Bold',
  'Extra bold',
  'Black',
].map((label, index) => ({ value: String((index + 1) * 100), label }));
const textAlignment = [
  { value: 'start', label: 'Start' },
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Center' },
  { value: 'right', label: 'Right' },
  { value: 'end', label: 'End' },
  { value: 'justify', label: 'Justified' },
];
const fontStyles = [
  { value: 'normal', label: 'Normal' },
  { value: 'italic', label: 'Italic' },
  { value: 'oblique', label: 'Oblique' },
];
const decorations = [
  { value: 'none', label: 'None' },
  { value: 'underline', label: 'Underline' },
  { value: 'line-through', label: 'Strikethrough' },
  { value: 'overline', label: 'Overline' },
];
const borderStyles = [
  { value: 'none', label: 'None' },
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dashed' },
  { value: 'dotted', label: 'Dotted' },
  { value: 'double', label: 'Double' },
];
const shadowOptions = [
  { label: 'None', value: 'none' },
  { label: 'Subtle', value: '0 2px 6px rgb(0 0 0 / 12%)' },
  { label: 'Raised', value: '0 8px 24px rgb(0 0 0 / 18%)' },
  { label: 'Inset', value: 'inset 0 1px 4px rgb(0 0 0 / 18%)' },
];
const gradientKinds = [
  { value: 'linear', label: 'Linear' },
  { value: 'radial', label: 'Radial' },
];

const sizeOptions = [
  { value: 'fixed', label: 'Fixed' },
  { value: 'hug', label: 'Hug' },
  { value: 'fill', label: 'Fill' },
];
const sizeOptionsWithSource = [...sizeOptions, { value: 'source', label: 'CSS', disabled: true }];

function SizeControls(context: FieldContext) {
  const t = useMessages();

  const { selection, styleAccess, disabled } = context;
  const [lockedRatio, setLockedRatio] = useState<number | null>(null);
  const sizing = { ...selection.sizing };
  for (const property of ['width', 'height', 'flexGrow', 'flexBasis'] as const) {
    sizing[property] = styleAccess?.read(property) ?? sizing[property];
  }
  const fixed = sizeMode(sizing, 'width') === 'fixed' && sizeMode(sizing, 'height') === 'fixed';
  const availableRatio = sizeRatio(selection.rect);
  const reason = !fixed
    ? t('Width and height must both be Fixed.')
    : lockedRatio === null && availableRatio === null
      ? t('The layer must have a rendered width and height.')
      : '';
  const ratio = fixed ? lockedRatio : null;
  const LockIcon = ratio === null ? Unlink : Link;

  return (
    <div className="inspector-size-controls">
      {(['width', 'height'] as const).map((axis) => {
        const label = axis === 'width' ? t('Width') : t('Height');
        const stylesForValue =
          ratio === null ? undefined : (value: string) => proportionalSize(axis, value, ratio);
        return (
          <ModeSizeRow
            key={axis}
            {...context}
            axis={axis}
            label={label}
            sizing={sizing}
            stylesForValue={stylesForValue}
            onModeSaved={() => setLockedRatio(null)}
          />
        );
      })}
      <div
        className="inspector-size-lock"
        title={reason ? t('Constrain proportions') + ' · ' + reason : t('Constrain proportions')}
      >
        <button
          type="button"
          className="inspector-layout-button"
          aria-label={t('Constrain proportions')}
          aria-pressed={ratio !== null}
          aria-description={reason || undefined}
          disabled={disabled || !!reason}
          title={reason || t('Constrain proportions')}
          onClick={() => setLockedRatio(ratio === null ? availableRatio : null)}
        >
          <LockIcon size={14} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

const tagOptions = [...sectioningTags, ...textTags].map((tag) => ({ value: tag, label: tag }));

/** The element's HTML tag. Layout and text elements can switch to another tag their content allows. */
function TagRow({ editor, selection, disabled }: FieldContext) {
  const t = useMessages();

  const [error, apply, pending] = useActionState(async (_: string | null, tag: string) => {
    try {
      await editor.writeTag(selection, tag);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : 'Tenaoshi could not change the tag.';
    }
  }, null);
  if (
    !/\.[jt]sx?:\d+:\d+(?::[a-f0-9]+)?$/i.test(selection.source) ||
    !tagOptions.some((option) => option.value === selection.tag)
  )
    return null;
  return (
    <div className="inspector-row">
      <span>{t('Tag')}</span>
      <div>
        <Selector
          label={t('HTML tag')}
          isLabelHidden
          size="sm"
          width="100%"
          options={tagOptions}
          value={selection.tag}
          isDisabled={disabled || pending}
          isLoading={pending}
          onChange={(next) => {
            if (next && next !== selection.tag) startTransition(() => apply(next));
          }}
        />
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

function ModeSizeRow({
  axis,
  label,
  sizing,
  stylesForValue,
  onModeSaved,
  ...context
}: FieldContext & {
  axis: SizeAxis;
  label: string;
  stylesForValue?(value: string): Record<SizeAxis, string>;
  onModeSaved(): void;
  sizing: FieldContext['selection']['sizing'];
}) {
  const t = useMessages();
  const japanese = useLanguage() === 'ja';
  const { selection, disabled } = context;
  const mode = sizeMode(sizing, axis);
  const { error, pending, reason, saveStyles } = useStyleAction({
    ...context,
    property: axis,
    label,
  });
  function changeMode(next: SizeMode) {
    const computed = selection.styles[axis];
    const fixed = computed?.endsWith('px')
      ? computed
      : Math.max(0, Math.round(selection.size[axis])) + 'px';
    saveStyles(
      () => sizeStyles(sizing, axis, next, fixed, selection.styles.display),
      () => {
        if (next !== 'fixed') onModeSaved();
      },
    );
  }
  return (
    <div
      className="inspector-row sizing-fields"
      title={reason}
      {...inspectOnActivation(context, axis)}
    >
      <span>{label}</span>
      <Selector
        label={label + (japanese ? 'の指定方法' : ' mode')}
        isLabelHidden
        size="sm"
        width="100%"
        options={(mode === 'source' ? sizeOptionsWithSource : sizeOptions).map((option) => ({
          ...option,
          label: option.label === 'Fill' && japanese ? t('Fill space') : t(option.label),
        }))}
        value={mode}
        isDisabled={disabled || pending || !!reason}
        isLoading={pending}
        onChange={(next) => {
          if (next === 'fixed' || next === 'hug' || next === 'fill') changeMode(next);
        }}
      />
      <StyleInput
        {...context}
        property={axis}
        label={label}
        stylesForValue={stylesForValue}
        disabled={disabled || pending || mode === 'hug' || mode === 'fill'}
        hideWarning
      />
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      <StyleWarning styleAccess={context.styleAccess} properties={[axis]} />
    </div>
  );
}

function TextRow(context: FieldContext) {
  const { editor, selection, disabled } = context;
  const t = useMessages();

  const [value, showPendingText] = useOptimistic(
    editor.getSnapshot().sourceCapabilities?.literalText ?? selection.text ?? '',
  );
  const [draft, setDraft] = usePropertyDraft(context, 'text');
  const [error, apply, pending] = useActionState(async (_: string | null, next: string) => {
    try {
      showPendingText(next);
      await editor.writeText(selection, next, undefined, true);
      setDraft(null);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : 'Tenaoshi could not save this text.';
    }
  }, null);
  const dirty = draft !== null && draft !== value;
  function commit() {
    if (draft !== null && dirty && !disabled && !pending) startTransition(() => apply(draft));
  }
  return (
    <div className="inspector-text">
      <TextArea
        label={t('Text content')}
        value={draft ?? value}
        onChange={setDraft}
        rows={2}
        size="sm"
        width="100%"
        isLoading={pending}
        isDisabled={disabled || pending}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setDraft(null);
          if (
            event.key === 'Enter' &&
            (event.ctrlKey || event.metaKey) &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            commit();
          }
        }}
      />
      {dirty && (
        <Button
          label={t('Apply text')}
          size="sm"
          variant="ghost"
          isDisabled={disabled || pending}
          onClick={commit}
        />
      )}
      {error && (
        <p role="alert" className="field-error">
          {t(error)}
        </p>
      )}
    </div>
  );
}

function GradientBuilder(context: FieldContext) {
  const { value, error, pending, reason, save } = useStyleAction({
    ...context,
    property: 'backgroundImage',
    label: 'Gradient',
  });
  const [kind, setKind] = useState('linear');
  const [angle, setAngle] = useState('135');
  const [start, setStart] = useState('#5d7df6');
  const [end, setEnd] = useState('#b5c6ff');
  const gradient =
    kind === 'radial'
      ? `radial-gradient(circle, ${start}, ${end})`
      : `linear-gradient(${angle}deg, ${start}, ${end})`;
  const valid = CSS.supports('background-image', gradient);
  const disabled = context.disabled || pending || !!reason;
  return (
    <details
      className="inspector-details"
      title={reason}
      {...inspectOnActivation(context, 'backgroundImage')}
    >
      <summary>Build gradient</summary>
      <div className="inspector-details-content">
        <div
          className="inspector-gradient"
          style={{ backgroundImage: valid ? gradient : undefined }}
          aria-hidden="true"
        />
        <div className="inspector-row">
          <span>Type</span>
          <Selector
            label="Gradient type"
            isLabelHidden
            size="sm"
            width="100%"
            options={gradientKinds}
            value={kind}
            isDisabled={disabled}
            onChange={(next) => {
              if (next) setKind(next);
            }}
          />
        </div>
        {kind === 'linear' && (
          <div className="inspector-row">
            <span>Angle °</span>
            <TextInput
              label="Gradient angle"
              isLabelHidden
              size="sm"
              width="100%"
              inputMode="decimal"
              value={angle}
              isDisabled={disabled}
              onChange={setAngle}
            />
          </div>
        )}
        <div className="inspector-row">
          <span>Stops</span>
          <div className="inspector-gradient-stops">
            <input
              type="color"
              className="inspector-swatch"
              aria-label="Gradient start color"
              value={start}
              disabled={disabled}
              onChange={(event) => setStart(event.currentTarget.value)}
            />
            <input
              type="color"
              className="inspector-swatch"
              aria-label="Gradient end color"
              value={end}
              disabled={disabled}
              onChange={(event) => setEnd(event.currentTarget.value)}
            />
          </div>
        </div>
        <div className="inspector-actions">
          <Button
            label="Apply gradient"
            size="sm"
            variant="ghost"
            isDisabled={disabled || !valid}
            onClick={() => save(() => gradient)}
          />
          {value && value !== 'none' && (
            <Button
              label="Clear image"
              size="sm"
              variant="ghost"
              isDisabled={disabled}
              onClick={() => save(() => 'none')}
            />
          )}
        </div>
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
      </div>
    </details>
  );
}

function ShadowBuilder(context: FieldContext) {
  const { pending, error, reason, save } = useStyleAction({
    ...context,
    property: 'boxShadow',
    label: 'Box shadow',
  });
  const [dimensions, setDimensions] = useState(['0', '4', '12', '0']);
  const [color, setColor] = useState('#000000');
  const [alpha, setAlpha] = useState(18);
  const shadow = `${dimensions.map((value) => value.trim() + 'px').join(' ')} ${color}${Math.round(
    (alpha * 255) / 100,
  )
    .toString(16)
    .padStart(2, '0')}`;
  const valid =
    dimensions.every((value) => value.trim() !== '') && CSS.supports('box-shadow', shadow);
  const disabled = context.disabled || pending || !!reason;

  return (
    <details
      className="inspector-details"
      title={reason}
      {...inspectOnActivation(context, 'boxShadow')}
    >
      <summary>Build shadow</summary>
      <div className="inspector-details-content">
        {['Shadow X', 'Shadow Y', 'Blur', 'Spread'].map((label, index) => (
          <div className="inspector-row" key={label}>
            <span>
              {label} <small>px</small>
            </span>
            <TextInput
              label={label}
              isLabelHidden
              size="sm"
              width="100%"
              inputMode="decimal"
              value={dimensions[index]}
              isDisabled={disabled}
              onChange={(value) =>
                setDimensions((previous) => previous.map((size, i) => (i === index ? value : size)))
              }
            />
          </div>
        ))}
        <div className="inspector-row">
          <span>Color</span>
          <div className="inspector-gradient-stops">
            <input
              type="color"
              className="inspector-swatch"
              aria-label="Shadow color"
              value={color}
              disabled={disabled}
              onChange={(event) => setColor(event.currentTarget.value)}
            />
            <input
              type="range"
              aria-label="Shadow alpha"
              min={0}
              max={100}
              value={alpha}
              disabled={disabled}
              onChange={(event) => setAlpha(event.currentTarget.valueAsNumber)}
            />
            <span aria-hidden="true">{alpha}%</span>
          </div>
        </div>
        <Button
          label="Apply shadow"
          size="sm"
          variant="ghost"
          isDisabled={disabled || !valid}
          onClick={() => save(() => shadow)}
        />
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
      </div>
    </details>
  );
}

export function SaveHint({ snapshot }: { snapshot: Snapshot }) {
  const japanese = useLanguage() === 'ja';
  return snapshot.sourceReady ? (
    <span className="save-hint">
      <kbd>Enter</kbd>
      {japanese ? (
        snapshot.stagedMode ? (
          'で保留'
        ) : (
          'で保存'
        )
      ) : (
        <> to {snapshot.stagedMode ? 'stage' : 'save'}</>
      )}
    </span>
  ) : null;
}

// Name the edited element before anything that acts on it.
export function SelectionHeading({ snapshot }: { snapshot: Snapshot }) {
  const { selection } = snapshot;
  if (!selection || inspectorMode(snapshot) !== 'single') return null;
  return (
    <div className="selection-title">
      <div className="selection-heading">
        <Icon icon={Frame} size="sm" />
        <strong>{selection.text || selection.tag}</strong>
      </div>
      <span className="selection-source" title={selection.source}>
        {selection.source
          .split('/')
          .pop()
          ?.replace(/(:\d+:\d+):[a-f0-9]+$/i, '$1')}
      </span>
    </div>
  );
}

type InspectorProps = {
  editor: EditorSession;
  snapshot: Snapshot;
  styleScope: StyleScope;
  hasHeader?: boolean;
};

// Hover and preview scrolling change the snapshot many times a second, but the
// inspector never reads them. Skip those renders of the whole property form.
const ignoredSnapshotKeys = new Set<keyof Snapshot>([
  'hovered',
  'previewScroll',
  'previewScrolling',
]);
function sameInspectorProps(previous: InspectorProps, next: InspectorProps) {
  if (
    previous.editor !== next.editor ||
    previous.hasHeader !== next.hasHeader ||
    previous.styleScope !== next.styleScope
  )
    return false;
  return (Object.keys(next.snapshot) as (keyof Snapshot)[]).every(
    (key) => ignoredSnapshotKeys.has(key) || Object.is(previous.snapshot[key], next.snapshot[key]),
  );
}

export const Inspector = memo(InspectorView, sameInspectorProps);

function insertionTarget(snapshot: Snapshot) {
  const { insertTool, frameTag, selection } = snapshot;
  const template =
    selection && /\.(vue|svelte|astro|html):\d+:\d+(?::[a-f0-9]+)?$/i.test(selection.source);
  const path = selection && layerPath(snapshot.layers, selection.instanceId);
  const tag = insertTool === 'frame' ? frameTag : insertTool === 'text' ? 'span' : 'div';
  const parent =
    selection &&
    snapshot.selectedIds.length === 1 &&
    selection.sharedInstances === 1 &&
    canReparentLayer(tag, selection.tag) &&
    (template
      ? insertTool === 'frame' || insertTool === 'text'
      : /\.[jt]sx?:\d+:\d+(?::[a-f0-9]+)?$/i.test(selection.source))
      ? selection
      : null;
  const conflict = parent && path?.find((layer) => forbiddenFrameAncestor(tag, layer.name));
  return { template, path, tag, parent, conflict };
}

function InsertPanel({ editor, snapshot }: Pick<InspectorProps, 'editor' | 'snapshot'>) {
  const t = useMessages();

  const japanese = useLanguage() === 'ja';
  const { insertTool, frameTag } = snapshot;
  const { template, path, tag, parent, conflict } = insertionTarget(snapshot);
  return (
    <div className="inspector-scroll">
      <section className="inspector-section" aria-label={t('Insert layer')}>
        <div className="inspector-section-heading">
          <h3>
            {t(
              'Insert {0}',
              japanese
                ? t(insertTool === 'frame' ? 'Frame' : insertTool === 'text' ? 'Text' : 'Rectangle')
                : (insertTool ?? ''),
            )}
          </h3>
          <Button
            label={t('Cancel')}
            size="sm"
            variant="ghost"
            onClick={() => editor.setInsertTool(null)}
          />
        </div>
        {insertTool === 'frame' && (
          <div className="inspector-row">
            <span>{t('Tag')}</span>
            <Selector
              label={t('Frame tag')}
              isLabelHidden
              size="sm"
              width="100%"
              value={frameTag}
              options={sectioningTags.map((value) => ({ value, label: '<' + value + '>' }))}
              onChange={(next) => {
                if (next) editor.setFrameTag(next);
              }}
            />
          </div>
        )}
        <p className="panel-message">
          {snapshot.sourceCapabilities?.blocked.insert
            ? t(snapshot.sourceCapabilities.blocked.insert)
            : template
              ? t('Use Frame or Text to append an unstyled child inside a static container.')
              : t('Draw on the canvas or select a parent in Layers to append a child.')}
        </p>
        {snapshot.canvasParent !== undefined ? (
          <p className="panel-message" role="status">
            Canvas parent · {snapshot.canvasParent}
          </p>
        ) : parent ? (
          <>
            <span className="selection-source" title={parent.source}>
              {path?.map((layer) => layer.className?.split(' ')[0] || layer.name).join(' › ')}
            </span>
            {conflict && (
              <p
                className="field-error"
                role="alert"
              >{`<${tag}> cannot go inside <${conflict.name}>. Choose another tag or parent.`}</p>
            )}
            <Button
              label={t('Insert <{0}> inside <{1}>', tag, parent.tag)}
              size="sm"
              isDisabled={!canInsert(snapshot) || !snapshot.sourceReady || !!conflict}
              onClick={() => void editor.insertIntoSelection()}
            />
          </>
        ) : (
          <p className="panel-message">
            {t('Select one JSX or static template container with its own source.')}
          </p>
        )}
      </section>
    </div>
  );
}

function inspectorMode(snapshot: Snapshot) {
  if (snapshot.insertTool) return 'insert';
  if (snapshot.selectionLocked) return 'locked';
  if (snapshot.selectedIds.length > 1) return 'multiple';
  return snapshot.selectedIds.length === 1 ? 'single' : 'empty';
}

function inspectorAvailability(snapshot: Snapshot) {
  // Batch editing checks each layer's source separately.
  const batchDisabled = snapshot.connection !== 'ready' || snapshot.saving || snapshot.interacting;
  return { batchDisabled, disabled: batchDisabled || !snapshot.sourceReady };
}

function MultipleSelection({
  editor,
  snapshot,
  styleScope,
  disabled,
}: InspectorProps & { disabled: boolean }) {
  const { selection } = snapshot;
  return selection ? (
    <BatchInspector
      key={snapshot.selectedIds.slice().sort().join(',')}
      editor={editor}
      selection={selection}
      comparisonKey={JSON.stringify([
        snapshot.selectedIds,
        styleScope.width,
        snapshot.previewPath,
        snapshot.previewSuffix,
        snapshot.previewReady,
        snapshot.styleRulesRevision,
        snapshot.previewStylesRevision,
      ])}
      ids={snapshot.selectedIds}
      disabled={disabled}
    />
  ) : (
    <div className="inspector-empty">
      <Icon icon={Frame} size="md" />
      <p>{snapshot.selectedIds.length} layers selected</p>
    </div>
  );
}

function InspectorView({ editor, snapshot, styleScope, hasHeader = true }: InspectorProps) {
  const t = useMessages();

  const { selection } = snapshot;
  const mode = inspectorMode(snapshot);
  const { batchDisabled, disabled } = inspectorAvailability(snapshot);
  const { styleAccess, sourceControl, sourcePending, sourceKey, textEditable } = useInspectorSource(
    editor,
    snapshot.selectedIds.length < 2 ? selection : null,
    snapshot.sourceReady,
    disabled,
    snapshot.stagedMode,
    styleScope,
  );
  const context = selection && {
    editor,
    selection,
    disabled: disabled || sourcePending,
    styleAccess,
  };
  return (
    <>
      {hasHeader && (
        <>
          <div className="panel-header">
            <h2>{t('Properties')}</h2>
            <SaveHint snapshot={snapshot} />
          </div>
          <SelectionHeading snapshot={snapshot} />
        </>
      )}
      {sourceControl && context && mode === 'single' && (
        <div className="inspector-destination">{sourceControl}</div>
      )}
      {mode === 'locked' ? (
        <p className="panel-message" role="status">
          {lockReason}
        </p>
      ) : mode === 'insert' ? (
        <InsertPanel editor={editor} snapshot={snapshot} />
      ) : mode === 'multiple' ? (
        <MultipleSelection
          editor={editor}
          snapshot={snapshot}
          styleScope={styleScope}
          disabled={batchDisabled}
        />
      ) : !context ? (
        <div className="inspector-empty">
          <Icon icon={MousePointer2} size="md" />
          <p>{t('Select a layer to inspect its layout.')}</p>
        </div>
      ) : (
        <div className="inspector-scroll" key={inspectorSelectionKey(context.selection)}>
          <SelectionSummary context={context} snapshot={snapshot} styleScope={styleScope} />
          <Fragment key={sourceKey}>
            <LayoutSections context={context} snapshot={snapshot} disabled={disabled} />
            <AppearanceSections
              context={context}
              stagedMode={snapshot.stagedMode}
              textEditable={textEditable}
            />
          </Fragment>
          <UnavailableEdits snapshot={snapshot} footer />
        </div>
      )}
    </>
  );
}

function UnavailableEdits({ snapshot, footer = false }: { snapshot: Snapshot; footer?: boolean }) {
  const t = useMessages();
  const blocked = snapshot.sourceCapabilities?.blocked;
  if (!blocked || !Object.keys(blocked).length) return null;
  // Keep editable properties in place when only layer-tree operations are unavailable.
  const treeOnly = Object.keys(blocked).every((key) => key === 'move' || key === 'delete');
  if (treeOnly !== footer) return null;
  const labels = {
    text: 'Text',
    class: 'Class',
    style: 'Style',
    insert: 'Insert',
    delete: 'Delete',
    move: 'Move',
  } satisfies Record<keyof typeof blocked, string>;
  return (
    <details className={footer ? 'inspector-section panel-message' : 'panel-message'}>
      <summary>{t('Unavailable edits')}</summary>
      {Object.entries(blocked).map(([key, reason]) => (
        <p key={key}>
          <strong>{t(labels[key as keyof typeof labels])}</strong> · {t(reason)}
        </p>
      ))}
    </details>
  );
}

function SelectionSummary({
  context,
  snapshot,
  styleScope,
}: {
  context: FieldContext;
  snapshot: Snapshot;
  styleScope: StyleScope;
}) {
  const t = useMessages();
  const { selection } = context;
  const sharedCount =
    selection.sharedInstances > 1
      ? t('{0} layers share this source.', selection.sharedInstances)
      : '';
  const blocked = snapshot.sourceCapabilities?.blocked;
  return (
    <section className="selection-summary" aria-label={t('Selected layer')}>
      <TagRow
        {...context}
        disabled={
          context.disabled ||
          snapshot.hasDraft ||
          Boolean(snapshot.insertTool) ||
          selection.sharedInstances !== 1 ||
          snapshot.sourceCapabilities?.scope === 'shared'
        }
      />
      {snapshot.sourceCapabilities?.row &&
      snapshot.sourceCapabilities.row.key === selection.rowKey &&
      snapshot.sourceCapabilities.row.text === selection.text ? (
        snapshot.stagedMode ? (
          <TextRow {...context} disabled={context.disabled || snapshot.hasDraft} />
        ) : (
          <p className="panel-message">{t('Use Staged mode to review one keyed row.')}</p>
        )
      ) : snapshot.sourceCapabilities?.scope === 'shared' && blocked?.text ? (
        <p className="panel-message">
          {sharedCount && sharedCount + ' '}
          {t(blocked.text)}
        </p>
      ) : (
        <UnavailableEdits snapshot={snapshot} />
      )}
      {sharedCount && snapshot.sourceCapabilities?.scope !== 'shared' && (
        <p className="panel-message">
          {sharedCount}{' '}
          {(styleScope.preferred === 'auto' || styleScope.preferred === 'tailwind') &&
          styleScope.componentOptions.length
            ? t('Choose a Scope for Tailwind edits.')
            : snapshot.stagedMode
              ? t('Use Instant to edit them together.')
              : t('Changes apply to all of them.')}
        </p>
      )}
      <SelectionFeedback context={context} snapshot={snapshot} />
    </section>
  );
}

function SelectionFeedback({ context, snapshot }: { context: FieldContext; snapshot: Snapshot }) {
  const { editor, selection } = context;
  const location = selectionSourceLocation(selection);
  return (
    <>
      {snapshot.error && snapshot.sourceReady && (
        <p role="alert" className="field-error">
          {notice(snapshot.error)}
        </p>
      )}
      {!snapshot.sourceReady && (
        <EditRecovery
          editor={editor}
          block={{
            kind: 'stale',
            message:
              snapshot.error ??
              (location
                ? 'Waiting for an editable source mapping.'
                : 'The selected element has no editable source mapping. Select an authored layer.'),
            ...(snapshot.connection === 'ready' &&
              location && {
                recovery: {
                  label: 'Recheck selected source',
                  run: editor.recheckSelectedSource,
                },
              }),
          }}
        />
      )}
    </>
  );
}

function LayoutSections({
  context,
  snapshot,
  disabled,
}: {
  context: FieldContext;
  snapshot: Snapshot;
  disabled: boolean;
}) {
  const t = useMessages();
  const { selection, editor, styleAccess } = context;
  const display = styleAccess?.read('display') || selection.styles.display;
  const position = styleAccess?.read('position') || selection.styles.position;
  const isFlex = !!display?.includes('flex');
  const isGrid = !!display?.includes('grid');
  return (
    <>
      <section className="inspector-section">
        <div className="inspector-section-heading">
          <h3>{t('Layout')}</h3>
          {snapshot.removableAutoLayout && (
            <Button
              label={t('Remove auto layout')}
              size="sm"
              variant="ghost"
              isDisabled={disabled || snapshot.hasDraft}
              onClick={() => void editor.removeAutoLayout()}
            />
          )}
        </div>
        <StyleSelect
          {...context}
          property="display"
          label={t('Display')}
          options={displayOptions}
        />
        {isFlex && <FlexLayoutControls {...context} />}
        {isGrid && (
          <>
            <ValueRow
              {...context}
              property="gridTemplateColumns"
              label={t('Columns')}
              format="grid"
              placeholder={t('3 or 1fr 2fr')}
            />
            <ValueRow
              {...context}
              property="gridTemplateRows"
              label={t('Rows')}
              format="grid"
              placeholder={t('2 or auto 1fr')}
            />
            <StyleSelect
              {...context}
              property="gridAutoFlow"
              label={t('Grid flow')}
              options={gridFlowOptions.map((o) => ({ ...o, label: t(o.label) }))}
            />
          </>
        )}
        {(isFlex || isGrid) && (
          <>
            <StyleSelect
              {...context}
              property="justifyContent"
              label={t('Distribute')}
              options={distributionOptions}
            />
            {isGrid && (
              <StyleSelect
                {...context}
                property="alignItems"
                label={t('Align items')}
                options={alignOptions}
              />
            )}
            <MetricRow label={t('Gap')} fields={gapFields} context={context} />
          </>
        )}
        <SizeControls {...context} />
        <details className="inspector-details">
          <summary>Size limits and overflow</summary>
          <div className="inspector-details-content">
            <MetricRow label={t('Min size')} fields={minSizeFields} context={context} />
            <MetricRow label={t('Max size')} fields={maxSizeFields} context={context} />
            <StyleSelect
              {...context}
              property="overflow"
              label={t('Overflow')}
              options={overflowOptions}
            />
          </div>
        </details>
      </section>
      <section className="inspector-section">
        <h3>{t('Position')}</h3>
        <StyleSelect
          {...context}
          property="position"
          label={t('Placement')}
          options={positionOptions}
        />
        {position && position !== 'static' && (
          <MetricRow label={t('Insets')} fields={insetFields} context={context} />
        )}
        {(selection.sizing.mainAxis || selection.sizing.gridItem) && (
          <StyleSelect
            {...context}
            property="alignSelf"
            label={t('Align self')}
            options={alignSelfOptions}
          />
        )}
      </section>
      <section className="inspector-section">
        <h3>{t('Spacing')}</h3>
        <MetricRow label={t('Padding')} fields={paddingFields} context={context} />
        <MetricRow label={t('Margin')} fields={marginFields} context={context} />
      </section>
    </>
  );
}

function AppearanceSections({
  context,
  stagedMode,
  textEditable,
}: {
  context: FieldContext;
  stagedMode: boolean;
  textEditable: boolean;
}) {
  const t = useMessages();
  const { selection, styleAccess } = context;
  return (
    <>
      <section className="inspector-section">
        <h3>{t('Typography')}</h3>
        {textEditable && selection.textEditable && (
          <TextRow
            {...context}
            disabled={
              context.disabled ||
              !!styleAccess?.scoped ||
              (stagedMode && selection.sharedInstances !== 1)
            }
          />
        )}
        <ValueRow {...context} property="fontFamily" label={t('Font family')} format="css" />
        <ValueRow {...context} property="fontSize" label={t('Font size')} />
        <StyleSelect {...context} property="fontWeight" label={t('Weight')} options={fontWeights} />
        <ValueRow {...context} property="lineHeight" label={t('Line height')} format="css" />
        <ValueRow {...context} property="letterSpacing" label={t('Letter spacing')} />
        <StyleSelect
          {...context}
          property="fontStyle"
          label={t('Font style')}
          options={fontStyles}
        />
        <StyleSelect
          {...context}
          property="textDecorationLine"
          label={t('Decoration')}
          options={decorations}
        />
        <StyleSelect
          {...context}
          property="textAlign"
          label={t('Text align')}
          options={textAlignment}
        />
        <ValueRow {...context} property="color" label={t('Text color')} format="color" />
      </section>
      <section className="inspector-section">
        <h3>{t('Appearance')}</h3>
        <ValueRow {...context} property="backgroundColor" label={t('Fill')} format="color" />
        <ValueRow {...context} property="backgroundImage" label={t('Image')} format="css" />
        <GradientBuilder {...context} />
        <ValueRow {...context} property="borderRadius" label={t('Corners')} />
        <details className="inspector-details">
          <summary>Individual corners</summary>
          <div className="inspector-details-content">
            <MetricRow label={t('Radius')} fields={cornerFields} context={context} />
          </div>
        </details>
        <ValueRow
          {...context}
          property="opacity"
          label={t('Opacity')}
          format="percent"
          suffix="%"
        />
      </section>
      <section className="inspector-section">
        <h3>{t('Stroke')}</h3>
        <StyleSelect
          {...context}
          property="borderStyle"
          label={t('Border style')}
          options={borderStyles}
        />
        <ValueRow {...context} property="borderWidth" label={t('Border width')} />
        <ValueRow {...context} property="borderColor" label={t('Border color')} format="color" />
      </section>
      <section className="inspector-section">
        <h3>{t('Effects')}</h3>
        <StyleSelect
          {...context}
          property="boxShadow"
          label={t('Shadow preset')}
          options={shadowOptions}
          placeholder="Choose…"
        />
        <ValueRow
          {...context}
          property="boxShadow"
          label={t('Box shadow')}
          format="css"
          placeholder="0 4px 12px rgb(0 0 0 / 15%)"
        />
        <ShadowBuilder {...context} />
      </section>
    </>
  );
}
