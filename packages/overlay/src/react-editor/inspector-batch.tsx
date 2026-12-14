import { ElementComparison } from './element-comparison.js';
import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import {
  Frame,
  AlignStartVertical,
  AlignCenterVertical,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignCenterHorizontal,
  AlignEndHorizontal,
  AlignHorizontalSpaceBetween,
  AlignVerticalSpaceBetween,
} from 'lucide-react';
import { Icon } from '@astryxdesign/core/Icon';
import type { EditorSession } from './session.js';
import type { Selection } from './editor-model.js';
import { ValueRow, type FieldContext } from './inspector-fields.js';

const actions = [
  ['x', 'start', 'Align left', AlignStartVertical],
  ['x', 'center', 'Align horizontal centers', AlignCenterVertical],
  ['x', 'end', 'Align right', AlignEndVertical],
  ['x', 'space', 'Distribute horizontal gaps', AlignHorizontalSpaceBetween],
  ['y', 'start', 'Align top', AlignStartHorizontal],
  ['y', 'center', 'Align vertical centers', AlignCenterHorizontal],
  ['y', 'end', 'Align bottom', AlignEndHorizontal],
  ['y', 'space', 'Distribute vertical gaps', AlignVerticalSpaceBetween],
] as const;

export function BatchInspector({
  editor,
  selection,
  ids,
  comparisonKey,
  disabled,
}: {
  editor: EditorSession;
  selection: Selection;
  ids: string[];
  comparisonKey: string;
  disabled: boolean;
}) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const reason = editor.batchReason(ids);
  const instant = editor.getSnapshot().stagedMode;
  const unavailable = reason || (instant ? 'Switch to Instant mode to arrange layers.' : '');
  const sharedGap = ids.every((id) => {
    const display = editor.batchStyle(id, 'display');
    return display?.includes('flex') || display?.includes('grid');
  });
  const context: FieldContext = {
    editor,
    selection,
    disabled,
    styleAccess: {
      read(property) {
        const values = ids.map((id) => editor.batchStyle(id, property) ?? '');
        return values.every((value) => value === values[0]) ? values[0] : 'Mixed';
      },
      write(property, value) {
        return editor.writeSelectedStyles(ids, { [property]: value });
      },
    },
  };

  return (
    <div className="inspector-scroll">
      <section className="selection-summary" aria-label="Selected layers">
        <div className="selection-heading">
          <Icon icon={Frame} size="sm" />
          <strong>{ids.length} layers selected</strong>
        </div>
        <ElementComparison key={comparisonKey} editor={editor} ids={ids} disabled={disabled} />
      </section>
      <section className="inspector-section" aria-label="Arrange selected layers">
        <h3>Arrange</h3>
        <div className="batch-arrange">
          {actions.map(([axis, mode, label, Glyph]) => {
            const hint =
              unavailable ||
              (mode === 'space' && ids.length < 3
                ? 'Select three or more layers for equal gaps.'
                : '');
            return (
              <button
                key={label}
                type="button"
                className="inspector-layout-button"
                title={hint || label}
                aria-label={label}
                disabled={disabled || working || !!hint}
                onClick={async () => {
                  setWorking(true);
                  setError('');
                  try {
                    await editor.arrangeSelected(ids, axis, mode);
                  } catch (cause) {
                    setError(cause instanceof Error ? cause.message : String(cause));
                  } finally {
                    setWorking(false);
                  }
                }}
              >
                <Glyph size={15} aria-hidden="true" />
              </button>
            );
          })}
        </div>
        {unavailable && <p className="panel-message">{unavailable}</p>}
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
        <div className="inspector-segments">
          {(['duplicate', 'delete'] as const).map((action) => (
            <Button
              key={action}
              size="sm"
              variant="secondary"
              label={(action === 'duplicate' ? 'Duplicate ' : 'Delete ') + ids.length}
              isDisabled={working || disabled || !editor.canRunStructureAction(action)}
              onClick={() => void editor.runStructureAction(action)}
            />
          ))}
        </div>
        {!reason && (
          <p className="panel-message">
            Duplicate and delete require direct children of the same JSX element or fragment.{' '}
            {ids.length < 3 && 'Select at least three layers for equal gaps.'}
          </p>
        )}
      </section>
      <section className="inspector-section" aria-label="Shared appearance">
        <h3>Appearance</h3>
        <ValueRow {...context} property="backgroundColor" label="Fill" format="color" />
        <ValueRow {...context} property="borderRadius" label="Corners" />
        <ValueRow {...context} property="opacity" label="Opacity" format="percent" />
      </section>
      <section className="inspector-section" aria-label="Shared spacing">
        <h3>Spacing</h3>
        {sharedGap ? (
          <>
            <ValueRow {...context} property="rowGap" label="Row gap" />
            <ValueRow {...context} property="columnGap" label="Column gap" />
          </>
        ) : (
          <p className="panel-message">
            To edit gaps together, select only flex or grid containers.
          </p>
        )}
        <ValueRow {...context} property="paddingTop" label="Top padding" />
        <ValueRow {...context} property="paddingRight" label="Right padding" />
        <ValueRow {...context} property="paddingBottom" label="Bottom padding" />
        <ValueRow {...context} property="paddingLeft" label="Left padding" />
      </section>
    </div>
  );
}
