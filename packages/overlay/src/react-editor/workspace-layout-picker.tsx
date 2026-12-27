import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Button } from '@astryxdesign/core/Button';
import { LayoutTemplate } from 'lucide-react';
import { useMessages } from './language.js';
import { editLayout, latestLayouts, observeSizes, remember, workspace } from './workspace.js';
import {
  defaultArrangement,
  layoutPresets,
  type Dock,
  type NamedLayout,
  type PreviewSplit,
  type WorkspaceArrangement,
} from './workspace-layouts.js';
import './workspace-layout-picker.css';

function matchesArrangement(
  savedArrangement: WorkspaceArrangement,
  arrangement: WorkspaceArrangement,
) {
  return (
    savedArrangement.compact === arrangement.compact &&
    savedArrangement.split === arrangement.split &&
    (['layers', 'properties'] as const).every((panel) => {
      const saved = savedArrangement[panel];
      const live = arrangement[panel];
      return saved.shown === live.shown && saved.width === live.width && saved.dock === live.dock;
    })
  );
}

export function WorkspaceLayoutPicker({
  arrangement,
  apply,
}: {
  arrangement: WorkspaceArrangement;
  apply(next: WorkspaceArrangement): void;
}) {
  const t = useMessages();
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [layouts, setLayouts] = useState(latestLayouts);
  const [active, setActive] = useState(workspace.activeLayout ?? '');
  const [selection, setSelection] = useState(() => layouts.find(({ id }) => id === active));
  const [name, setName] = useState(selection?.name ?? '');
  const [error, setError] = useState('');
  useEffect(() => observeSizes(() => setLayouts(latestLayouts())), []);
  // Keep the revision the user actually selected, even when another tab refreshes the list.
  const current = layouts.find(({ id }) => id === active);
  const changed = selection && JSON.stringify(selection) !== JSON.stringify(current);
  const selected = changed ? undefined : selection;
  // Allow reselecting a modified layout without losing the target for Update and Delete.
  const snapshot = selected ?? layoutPresets.find(({ id }) => id === active);
  const matchesSnapshot = snapshot && matchesArrangement(snapshot.arrangement, arrangement);
  function select(id: string, next: WorkspaceArrangement) {
    setActive(id);
    const saved = layouts.find((layout) => layout.id === id);
    setSelection(saved);
    setName(saved?.name ?? '');
    setError('');
    remember({ activeLayout: id });
    apply(next);
  }
  function save(previous?: NamedLayout) {
    const label = name.trim();
    if (
      !label ||
      layouts.some(
        (layout) => layout.id !== previous?.id && layout.name.toLowerCase() === label.toLowerCase(),
      )
    ) {
      setError('Enter a unique layout name.');
      return;
    }
    const id = previous?.id ?? 'saved-' + (globalThis.crypto.randomUUID?.() ?? String(Date.now()));
    update(previous, { id, name: label, arrangement });
  }
  function update(previous: NamedLayout | undefined, next?: NamedLayout) {
    try {
      const updated = editLayout(previous, next);
      if (!updated) {
        setLayouts(latestLayouts());
        throw new Error(
          'The saved layouts changed or reached their limit. Check the list and try again.',
        );
      }
      setLayouts(updated);
      setError('');
      setSelection(next);
      setName(next?.name ?? '');
      setActive(next?.id ?? '');
      remember({ activeLayout: next?.id ?? '' });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Cannot save workspace layouts.');
    }
  }
  const dock = (panel: 'layers' | 'properties', next: Dock) =>
    apply({ ...arrangement, [panel]: { ...arrangement[panel], dock: next } });
  return (
    <>
      <IconButton
        label={t('Workspace layouts')}
        tooltip={t('Workspace layouts')}
        size="sm"
        variant="ghost"
        aria-haspopup="dialog"
        icon={<Icon icon={LayoutTemplate} size="sm" />}
        onClick={() => dialog.current?.showModal()}
      />
      <dialog
        ref={dialog}
        className="staged-dialog workspace-layout-picker"
        aria-labelledby={heading}
      >
        <div className="staged-dialog-body">
          <header>
            <h2 id={heading}>{t('Workspace layouts')}</h2>
            <Button
              label={t('Close')}
              size="sm"
              variant="ghost"
              onClick={() => dialog.current?.close()}
            />
          </header>
          <div className="staged-review workspace-layout-fields">
            <label>
              {t('Layout')}
              <select
                value={matchesSnapshot ? active : ''}
                onChange={(event) => {
                  const next = [...layoutPresets, ...layouts].find(
                    ({ id }) => id === event.currentTarget.value,
                  );
                  if (next) select(next.id, next.arrangement);
                }}
              >
                <option value="" disabled>
                  {t('Current layout')}
                </option>
                <optgroup label={t('Presets')}>
                  {layoutPresets.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {t(name)}
                    </option>
                  ))}
                </optgroup>
                {layouts.length > 0 && (
                  <optgroup label={t('Saved layouts')}>
                    {layouts.map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            <label>
              {t('Layers dock')}
              <select
                value={arrangement.layers.dock}
                onChange={(event) =>
                  dock('layers', event.currentTarget.value === 'right' ? 'right' : 'left')
                }
              >
                <option value="left">{t('Left')}</option>
                <option value="right">{t('Right')}</option>
              </select>
            </label>
            <label>
              {t('Properties dock')}
              <select
                value={arrangement.properties.dock}
                onChange={(event) =>
                  dock('properties', event.currentTarget.value === 'right' ? 'right' : 'left')
                }
              >
                <option value="left">{t('Left')}</option>
                <option value="right">{t('Right')}</option>
              </select>
            </label>
            <label>
              {t('Viewport comparison layout')}
              <select
                value={arrangement.split}
                onChange={(event) =>
                  apply({ ...arrangement, split: event.currentTarget.value as PreviewSplit })
                }
              >
                <option value="single">{t('Single')}</option>
                <option value="horizontal">{t('Side by side')}</option>
                <option value="vertical">{t('Stacked vertically')}</option>
              </select>
            </label>
            <label>
              {t('Layout name')}
              <input
                value={name}
                maxLength={50}
                onChange={(event) => setName(event.currentTarget.value)}
              />
            </label>
            {(error || changed) && (
              <p className="staged-error" role="alert">
                {t(error || 'This layout changed in another tab. Select it again to reload it.')}
              </p>
            )}
          </div>
          <footer>
            <Button
              label={t('Reset layout')}
              size="sm"
              variant="ghost"
              onClick={() => select('', defaultArrangement)}
            />
            {selected && (
              <Button
                label={t('Delete layout')}
                size="sm"
                variant="ghost"
                onClick={() => update(selected)}
              />
            )}
            {selected && (
              <Button
                label={t('Update layout')}
                size="sm"
                variant="secondary"
                onClick={() => save(selected)}
              />
            )}
            <Button
              label={t('Save as new layout')}
              size="sm"
              variant="primary"
              onClick={() => save()}
            />
          </footer>
        </div>
      </dialog>
    </>
  );
}
