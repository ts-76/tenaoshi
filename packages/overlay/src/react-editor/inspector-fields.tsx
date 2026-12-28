import { notice, useMessages } from './language.js';
import {
  startTransition,
  useActionState,
  useId,
  useOptimistic,
  useState,
  useSyncExternalStore,
} from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { hasErrorCode, parseColor } from '@tenaoshi/core';
import { RotateCcw } from 'lucide-react';
import type { EditorSession } from './session.js';
import { canRecoverText, type Selection, type StyleProperty } from './editor-model.js';
import { EditRecovery, type EditBlock } from './edit-recovery.js';
import type { SourceRevision } from './draft-storage.js';

export interface FieldContext {
  editor: EditorSession;
  selection: Selection;
  disabled: boolean;
  styleAccess?: {
    read(property: StyleProperty): string | undefined;
    write(property: StyleProperty, value: string): Promise<void>;
    writeMany?(styles: Partial<Record<StyleProperty, string>>): Promise<void>;
    reason?(property: StyleProperty): string | undefined;
    block?(property: StyleProperty): EditBlock | undefined;
    /** The edit can be saved, but the canvas would not show it. */
    warning?(property: StyleProperty): string | undefined;
    inspect?(property: StyleProperty): void;
    scoped?: boolean;
    recovery?(property: StyleProperty): { scope: string; revisions: SourceRevision[] } | undefined;
    canReset?(property: StyleProperty): boolean;
    reset?(property: StyleProperty): Promise<void>;
  };
}

// A pointer focuses the trigger before click. Resizing the summary then can
// move it out from under the pointer and prevent the click from firing.
export function inspectOnActivation({ styleAccess }: FieldContext, property: StyleProperty) {
  return {
    onFocusCapture(event: React.FocusEvent<HTMLElement>) {
      if (!event.currentTarget.matches(':active')) styleAccess?.inspect?.(property);
    },
    onClickCapture: () => styleAccess?.inspect?.(property),
  };
}

const noSubscription = () => () => {};

type FieldProps = FieldContext & { property: StyleProperty; label: string };
type FieldFormat = 'length' | 'css' | 'grid' | 'percent' | 'color';
type StyleValues = Partial<Record<StyleProperty, string>>;
type StyleCommand = ({ resolveStyles(): StyleValues } | { reset: true }) & { onSaved?: () => void };

export function useStyleAction({ editor, selection, property, styleAccess }: FieldProps) {
  const authoredSize =
    property === 'width' || property === 'height' ? selection.sizing[property] : '';
  const observed =
    styleAccess?.read(property) ?? (authoredSize || selection.styles[property] || '');
  const reason = styleAccess?.reason?.(property);
  const block = styleAccess?.block?.(property);
  const [value, showPendingValue] = useOptimistic(observed);
  const [failure, action, pending] = useActionState(
    async (_: Error | null, command: StyleCommand) => {
      try {
        if ('reset' in command) await styleAccess?.reset?.(property);
        else {
          const styles = command.resolveStyles();
          const cssValue = styles[property];
          if (cssValue !== undefined) showPendingValue(cssValue);
          if (styleAccess?.writeMany) await styleAccess.writeMany(styles);
          else if (!styleAccess) await editor.writeAutoStyles(selection, styles);
          else if (cssValue !== undefined && Object.keys(styles).length === 1)
            await styleAccess.write(property, cssValue);
          else throw new Error('This style source cannot save multiple values together.');
        }
        command.onSaved?.();
        return null;
      } catch (error) {
        return error instanceof Error ? error : new Error('Tenaoshi could not save this value.');
      }
    },
    null,
  );
  return {
    value,
    error: failure?.message,
    pending,
    reason,
    block,
    conflict:
      failure &&
      (hasErrorCode(failure, 'STALE_DIGEST') || hasErrorCode(failure, 'RECOVERY_CONFLICT'))
        ? {
            kind: 'conflict' as const,
            message: failure.message,
            recovery: { label: 'Recheck selected source', run: editor.recheckSelectedSource },
          }
        : undefined,
    save(resolveValue: () => string, onSaved?: () => void) {
      if (reason) return;
      startTransition(() =>
        action({ resolveStyles: () => ({ [property]: resolveValue() }), onSaved }),
      );
    },
    saveStyles(resolveStyles: () => StyleValues, onSaved?: () => void) {
      if (reason) return;
      startTransition(() => action({ resolveStyles, onSaved }));
    },
    reset:
      styleAccess?.reset && styleAccess.canReset?.(property)
        ? (onSaved?: () => void) => startTransition(() => action({ reset: true, onSaved }))
        : undefined,
  };
}

const decimal = /^-?(?:\d+\.?\d*|\.\d+)$/;

const longPixels = /^(-?\d+\.\d{3,})px$/;

function inputValue(value: string, format: FieldFormat) {
  if (format === 'percent' && decimal.test(value))
    return String(Math.round(Number(value) * 10000) / 100);
  const pixels = format === 'length' && longPixels.exec(value);
  if (pixels) return Math.round(Number(pixels[1]) * 100) / 100 + 'px';
  return value;
}

function cssValue(draft: string, format: FieldFormat) {
  const value = draft.trim();
  if (!value) throw new Error('Enter a CSS value.');
  if (format === 'percent') {
    const amount = value.endsWith('%') ? value.slice(0, -1) : value;
    const number = Number(amount);
    if (!decimal.test(amount) || number < 0 || number > 100)
      throw new Error('Enter a percentage from 0 to 100.');
    return String(number / 100);
  }
  if (format === 'grid' && /^\d+$/.test(value)) {
    const count = Number(value);
    if (count < 1 || count > 64) throw new Error('Enter a track count from 1 to 64.');
    return `repeat(${count}, minmax(0, 1fr))`;
  }
  return format === 'length' && decimal.test(value) ? value + 'px' : value;
}

function toHex(color: NonNullable<ReturnType<typeof parseColor>>) {
  const channel = (value: number) =>
    Math.min(255, Math.max(0, Math.round(value)))
      .toString(16)
      .padStart(2, '0');
  return '#' + channel(color.r) + channel(color.g) + channel(color.b);
}

function pickerColor(value: string) {
  // The native picker emits an opaque sRGB hex value. Only expose it for
  // colors the legacy parser can represent without changing color space.
  if (!CSS.supports('color', value) || /\bnone\b/i.test(value)) return null;
  if (value.includes('(') && !/^(?:rgba?|hsla?)\([\d.e+% ,/\s-]+\)$/i.test(value)) return null;
  const color = parseColor(value);
  if (!color || ![color.r, color.g, color.b, color.a].every(Number.isFinite)) return null;
  const hexAlpha = /^#(?:[\da-f]{3}([\da-f])|[\da-f]{6}([\da-f]{2}))$/i.exec(value);
  return {
    ...color,
    a: hexAlpha
      ? parseInt(hexAlpha[2] ?? hexAlpha[1].repeat(2), 16) / 255
      : Math.max(0, Math.min(1, color.a)),
  };
}

function colorWithAlpha(hex: string, alpha: number) {
  const color = parseColor(hex);
  return color && alpha < 1 ? `rgb(${color.r} ${color.g} ${color.b} / ${alpha})` : hex;
}

export function ResetButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick(): void;
}) {
  const t = useMessages();
  const name = t('Reset {0}', label);
  return (
    <IconButton
      label={name}
      tooltip={name}
      size="sm"
      variant="ghost"
      isDisabled={disabled}
      icon={<Icon icon={RotateCcw} size="sm" />}
      onClick={onClick}
    />
  );
}

export function StyleWarning({
  styleAccess,
  properties,
}: Pick<FieldContext, 'styleAccess'> & { properties: readonly StyleProperty[] }) {
  const t = useMessages();
  const warning = properties
    .filter((property) => !styleAccess?.reason?.(property))
    .map((property) => styleAccess?.warning?.(property))
    .find(Boolean);
  return warning ? <p className="field-warning">{t(warning)}</p> : null;
}

export function usePropertyDraft(
  { editor, selection, styleAccess }: FieldContext,
  property: StyleProperty | 'text',
) {
  const [input, setInput] = useState<{ key: string; value: string } | null>(null);
  const target = editor.recoverySelection(selection);
  const source =
    property === 'text' ? { scope: 'text', revisions: [] } : styleAccess?.recovery?.(property);
  const mode = editor.staged.getSnapshot().mode;
  const field = target &&
    source &&
    (property !== 'text' || canRecoverText(selection)) && {
      ...source,
      target,
      property,
      mode,
      value: '',
    };
  const recovered = useSyncExternalStore(editor.drafts?.subscribe ?? noSubscription, () =>
    editor.drafts?.getProperty(field || undefined),
  );
  const key = JSON.stringify([
    editor.getSnapshot().previewPath,
    selection.instanceId,
    selection.source,
    property,
    source?.scope,
  ]);
  // A stored draft owns the field. Do not keep a second value that can reappear in another mode.
  if (recovered !== undefined && input?.key === key) setInput(null);
  function setDraft(value: string | null) {
    setInput((current) =>
      value !== null ? { key, value } : current?.key === key ? null : current,
    );
    if (field) editor.drafts?.setProperty(field, value);
  }
  return [recovered ?? (input?.key === key ? input.value : null), setDraft] as const;
}

type StyleAction = ReturnType<typeof useStyleAction>;

function FieldFeedback({
  action,
  editor,
  id,
  hideRecovery,
}: {
  action: StyleAction;
  editor: EditorSession;
  id: string;
  hideRecovery?: boolean;
}) {
  const { conflict, block, error } = action;
  const recovery = conflict ?? (hideRecovery ? undefined : block);
  return (
    <>
      {recovery && <EditRecovery id={id} block={recovery} editor={editor} />}
      {error && !conflict && (
        <p role="alert" className="field-error">
          {notice(error)}
        </p>
      )}
    </>
  );
}

function validatedValue(name: StyleProperty, draft: string, format: FieldFormat) {
  const next = cssValue(draft, format);
  const property = name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
  if (!CSS.supports(property, next)) {
    throw new Error(
      /^-[\d.]+$/.test(draft.trim()) && format === 'length'
        ? 'Enter a non-negative pixel value.'
        : 'Enter a valid CSS value.',
    );
  }
  return next;
}

function colorControls(
  colorValue: string,
  label: string,
  disabled: boolean,
  dirty: boolean,
  setDraft: (value: string) => void,
  commit: () => void,
  t: ReturnType<typeof useMessages>,
) {
  const color = pickerColor(colorValue);
  const alpha = color ? Math.round(color.a * 100) : 100;
  const hex = color ? toHex(color) : '#000000';
  const contextDependent = /\\|\b(?:currentcolor|var|env|attr|light-dark)\b/i;
  const preview =
    !color && !contextDependent.test(colorValue) && CSS.supports('color', colorValue)
      ? colorValue
      : undefined;

  return {
    swatch: color ? (
      <input
        type="color"
        className="inspector-swatch"
        aria-label={t('{0} picker', label)}
        value={hex}
        disabled={disabled}
        onChange={(event) => setDraft(colorWithAlpha(event.currentTarget.value, color.a))}
      />
    ) : (
      <span className="inspector-swatch inspector-color-preview" aria-hidden="true">
        <span style={{ backgroundColor: preview }} />
      </span>
    ),
    alphaControl: (color || dirty) && (
      <div className="inspector-alpha">
        {color && (
          <>
            <input
              type="range"
              aria-label={t('{0} alpha', label)}
              min={0}
              max={100}
              value={alpha}
              disabled={disabled}
              onChange={(event) =>
                setDraft(colorWithAlpha(hex, event.currentTarget.valueAsNumber / 100))
              }
            />
            <span aria-hidden="true">{alpha}%</span>
          </>
        )}
        {dirty && (
          <Button
            label={t('Apply')}
            aria-label={t('Apply {0}', label)}
            size="sm"
            variant="ghost"
            isDisabled={disabled}
            onClick={commit}
          />
        )}
      </div>
    ),
  };
}

export function StyleInput({
  axis,
  format = 'length',
  placeholder,
  stylesForValue,
  hideWarning,
  hideRecovery,
  ...props
}: FieldProps & {
  axis?: string;
  format?: FieldFormat;
  placeholder?: string;
  stylesForValue?(value: string): StyleValues;
  /** Set when the surrounding row shows the warning once for several fields. */
  hideWarning?: boolean;
  hideRecovery?: boolean;
}) {
  const t = useMessages();
  const action = useStyleAction(props);
  const { value, pending, reason, block, conflict, saveStyles, reset } = action;
  const reasonId = useId();
  const [draft, setDraft] = usePropertyDraft(props, props.property);
  const observed = inputValue(value, format);
  const visual = draft ?? observed;
  const disabled = props.disabled || pending || !!reason;
  const dirty = draft !== null && draft.trim() !== observed;
  const controls =
    format === 'color'
      ? colorControls(visual.trim(), props.label, disabled, dirty, setDraft, commit, t)
      : undefined;

  function commit() {
    if (draft === null || disabled || !dirty) return;
    saveStyles(
      () => {
        try {
          const next = validatedValue(props.property, draft, format);
          return stylesForValue?.(next) ?? { [props.property]: next };
        } catch (error) {
          setDraft(null);
          throw error;
        }
      },
      () => setDraft(null),
    );
  }

  return (
    <div
      className="metric-field"
      title={block ? undefined : reason}
      {...inspectOnActivation(props, props.property)}
    >
      <div
        className="metric-control"
        data-prefixed={!!axis}
        data-color={format === 'color'}
        data-reset={!!reset}
      >
        {axis && (
          <span className="metric-axis" aria-hidden="true">
            {axis}
          </span>
        )}
        {controls?.swatch}
        <TextInput
          aria-describedby={!hideRecovery && (conflict || block) ? reasonId : undefined}
          label={props.label}
          isLabelHidden
          size="sm"
          width="100%"
          inputMode={format === 'percent' ? 'decimal' : 'text'}
          value={visual}
          placeholder={placeholder ?? (value === 'normal' ? 'Auto' : value)}
          onChange={setDraft}
          onEnter={commit}
          isDisabled={disabled}
          isLoading={pending}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setDraft(null);
          }}
        />
        {reset && (
          <ResetButton
            label={props.label}
            disabled={disabled}
            onClick={() => reset(() => setDraft(null))}
          />
        )}
      </div>
      {controls?.alphaControl}
      <FieldFeedback
        action={action}
        editor={props.editor}
        id={reasonId}
        hideRecovery={hideRecovery}
      />
      {!hideWarning && (
        <StyleWarning styleAccess={props.styleAccess} properties={[props.property]} />
      )}
    </div>
  );
}

export function StyleSelect({
  options,
  placeholder,
  ...props
}: FieldProps & {
  options: { value: string; label: string }[];
  placeholder?: string;
}) {
  const action = useStyleAction(props);
  const { value, pending, reason, block, conflict, save, reset } = action;
  const reasonId = useId();
  const disabled = props.disabled || pending || !!reason;
  const current = value === 'flex-start' ? 'start' : value === 'flex-end' ? 'end' : value;
  return (
    <div
      className="inspector-row"
      title={block ? undefined : reason}
      {...inspectOnActivation(props, props.property)}
    >
      <span>{props.label}</span>
      <div>
        <div className="metric-control" data-reset={!!reset}>
          <Selector
            aria-describedby={conflict || block ? reasonId : undefined}
            label={props.label}
            isLabelHidden
            size="sm"
            width="100%"
            options={options}
            value={current}
            placeholder={placeholder ?? (value || 'Select…')}
            isDisabled={disabled}
            isLoading={pending}
            onChange={(next) => {
              if (next && next !== current) save(() => next);
            }}
          />
          {reset && <ResetButton label={props.label} disabled={disabled} onClick={() => reset()} />}
        </div>
        <FieldFeedback action={action} editor={props.editor} id={reasonId} />
        <StyleWarning styleAccess={props.styleAccess} properties={[props.property]} />
      </div>
    </div>
  );
}

export function MetricRow({
  label,
  fields,
  format,
  context,
}: {
  label: string;
  fields: ReadonlyArray<readonly [StyleProperty, string, string]>;
  format?: FieldFormat;
  context: FieldContext;
}) {
  const reasons = fields.flatMap(([property]) => {
    const block = context.styleAccess?.block?.(property);
    return block ? [block] : [];
  });
  const blocks = [...new Map(reasons.map((block) => [block.message, block])).values()];
  const groupReason = useId();
  return (
    <div
      className="inspector-row"
      role="group"
      aria-label={label}
      aria-describedby={blocks.length ? groupReason : undefined}
    >
      <span>{label}</span>
      <div>
        <div className="metrics">
          {fields.map(([property, label, axis]) => (
            <StyleInput
              key={property}
              {...context}
              {...{ property, label, axis, format }}
              hideWarning
              hideRecovery
            />
          ))}
        </div>
        {blocks.length > 0 && (
          <div id={groupReason}>
            {blocks.map((block) => (
              <EditRecovery key={block.message} block={block} editor={context.editor} />
            ))}
          </div>
        )}
        <StyleWarning
          styleAccess={context.styleAccess}
          properties={fields.map(([property]) => property)}
        />
      </div>
    </div>
  );
}

export function ValueRow({
  label,
  suffix,
  ...props
}: Parameters<typeof StyleInput>[0] & { suffix?: string }) {
  return (
    <div className="inspector-row">
      <span>
        {label}
        {suffix && <small>{suffix}</small>}
      </span>
      <StyleInput {...props} label={label} />
    </div>
  );
}
