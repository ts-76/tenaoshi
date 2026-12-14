import { useLayoutEffect, useRef, useState } from 'react';
import { useMessages } from './language.js';
import {
  viewportPresets,
  validViewports,
  minCustomWidth,
  maxCustomWidth,
  minBoardHeight,
  maxBoardHeight,
  type NamedViewport,
  type ViewportPreset,
} from './responsive-boards.js';

export function ViewportSizes({
  sizes,
  current,
  width,
  height,
  apply,
  close,
}: {
  sizes: NamedViewport[];
  current: ViewportPreset;
  width: number;
  height: number;
  apply: (next: NamedViewport[], selected: ViewportPreset) => void;
  close: () => void;
}) {
  const t = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);
  const [editing, setEditing] = useState(sizes.find((p) => p.value === current.value));
  const [name, setName] = useState(editing?.label ?? '');
  const [w, setW] = useState(String(editing?.width ?? width));
  const [h, setH] = useState(String(editing?.height ?? height));
  const draft = {
    value: editing?.value ?? 'saved-new',
    label: name.trim(),
    width: Number(w),
    height: Number(h),
  };
  const next = editing ? sizes.map((p) => (p === editing ? draft : p)) : [...sizes, draft];
  const valid = validViewports(next);
  const devices = viewportPresets.filter((p) => p.category);
  return (
    <dialog
      className="staged-dialog page-boards viewport-sizes"
      aria-label={t('Viewport sizes')}
      ref={dialog}
      onCancel={close}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          if (!editing)
            draft.value = 'saved-' + crypto.getRandomValues(new Uint32Array(3)).join('-');
          apply(next, draft);
        }}
      >
        <header>
          <h2>{t('Viewport sizes')}</h2>
          <button type="button" onClick={close}>
            {t('Close')}
          </button>
        </header>
        <section>
          <label>
            {t('Device sizes (CSS px)')}
            <select
              value=""
              onChange={(e) => {
                const p = devices.find((p) => p.value === e.target.value);
                if (p) apply(sizes, p);
              }}
            >
              <option disabled value="">
                {t('Choose a device')}
              </option>
              {Array.from(new Set(devices.map((p) => p.category!))).map((category) => (
                <optgroup key={category} label={t(category)}>
                  {devices
                    .filter((p) => p.category === category)
                    .map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label} · {p.width} × {p.height} px
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>
          <p>{t('Saved for this project in this browser.')}</p>
          <label>
            {t('Project sizes')}
            <select
              value={editing?.value ?? ''}
              onChange={(e) => {
                const p = sizes.find((p) => p.value === e.target.value);
                setEditing(p);
                setName(p?.label ?? '');
                setW(String(p?.width ?? width));
                setH(String(p?.height ?? height));
              }}
            >
              <option value="">{t('New size')}</option>
              {sizes.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label} · {p.width} × {p.height} px
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('Size name')}
            <input maxLength={48} required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="size-fields">
            <label>
              {t('Width (px)')}
              <input
                type="number"
                required
                min={minCustomWidth}
                max={maxCustomWidth}
                value={w}
                onChange={(e) => setW(e.target.value)}
              />
            </label>
            <label>
              {t('Height (px)')}
              <input
                type="number"
                required
                min={minBoardHeight}
                max={maxBoardHeight}
                value={h}
                onChange={(e) => setH(e.target.value)}
              />
            </label>
          </div>
          {!valid && (
            <small role="status">
              {t('Use a unique name, width 240–4096 and height 120–4096 in whole CSS pixels.')}
            </small>
          )}
        </section>
        <footer>
          {editing && (
            <button
              type="button"
              onClick={() =>
                apply(
                  sizes.filter((p) => p !== editing),
                  current === editing ? viewportPresets[0] : current,
                )
              }
            >
              {t('Delete')}
            </button>
          )}
          <button type="button" onClick={close}>
            {t('Cancel')}
          </button>
          <button type="submit" disabled={!valid}>
            {t(editing ? 'Update and use' : 'Save and use')}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
