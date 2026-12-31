import { useEffect, useRef } from 'react';
import { playground, sampleStyles, type PlaygroundItem } from './playground.js';
import { useMessages } from './language.js';

export function PlaygroundControls({
  controls,
  change,
  composed = false,
}: {
  controls: ReturnType<typeof playground>['controls'];
  change: (name: string, value: string | null) => void;
  composed?: boolean;
}) {
  const t = useMessages();
  const label = (name: string) => (composed ? t('Composition · {0}', name) : name);
  return (
    <>
      {controls.map(({ name, kind, choices, optional, value, initial }) => (
        <div key={name}>
          {optional && (
            <label>
              <input
                type="checkbox"
                checked={value != null}
                onChange={(e) => change(name, e.target.checked ? initial : null)}
              />
              {label(t('Include {0}', name))}
            </label>
          )}
          {value != null && (
            <label>
              {name}
              {choices ? (
                <select
                  aria-label={label(name)}
                  value={value}
                  onChange={(e) => change(name, e.target.value)}
                >
                  {[...new Set(choices)].map((label) => (
                    <option key={label} value={label}>
                      {label}
                    </option>
                  ))}
                </select>
              ) : kind === 'boolean' ? (
                <input
                  aria-label={label(name)}
                  type="checkbox"
                  checked={value === 'true'}
                  onChange={(e) => change(name, String(e.target.checked))}
                />
              ) : (
                <input
                  aria-label={label(name)}
                  type={kind === 'number' ? 'number' : 'text'}
                  step={kind === 'number' ? 'any' : undefined}
                  maxLength={256}
                  value={value}
                  onChange={(e) => change(name, e.target.value)}
                />
              )}
            </label>
          )}
        </div>
      ))}
    </>
  );
}

export function Composition({
  items,
  setItems,
  active,
  setActive,
  graph,
  dark,
  setDark,
  stacked,
  stack,
}: {
  items: PlaygroundItem[];
  setItems: (items: PlaygroundItem[]) => void;
  active: number;
  setActive: (index: number) => void;
  graph: Parameters<typeof sampleStyles>[1];
  dark: boolean;
  setDark: (value: boolean) => void;
  stacked: boolean;
  stack: (value: boolean) => void;
}) {
  const t = useMessages();

  const sample = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    sample.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active, items.length, stacked]);
  const item = items[active];
  const previews = items.map(({ doc, labels, tokens }) => {
    const model = playground(doc, labels);
    return { ...sampleStyles(doc, graph, model.selected, tokens, dark), model };
  });
  function update(changes: Partial<PlaygroundItem>) {
    setItems(items.map((row, i) => (i === active ? { ...item, ...changes } : row)));
  }
  function move(step: number) {
    const next = items.slice();
    next.splice(active, 1);
    next.splice(active + step, 0, item);
    setItems(next);
    setActive(active + step);
  }
  return (
    <section className="playground-composition">
      <h3>{t('Composition · {0}', items.length)}</h3>
      <div
        className="component-sample"
        data-dark={dark}
        style={{
          overflow: 'auto',
          flexDirection: stacked ? 'column' : 'row',
          gap: 12,
          alignItems: 'safe center',
          justifyContent: 'safe center',
          padding: 12,
        }}
      >
        {items.map(({ text }, i) => (
          <span
            key={i}
            ref={i === active ? sample : null}
            style={{
              ...previews[i].style,
              flexShrink: 0,
              outline: i === active ? '2px solid #5891ea' : undefined,
              outlineOffset: 3,
            }}
          >
            {text}
          </span>
        ))}
      </div>
      <small>{t('Static style sample only. Project CSS and component code are not run.')}</small>
      <div className="organize-tools">
        <label>
          <input type="checkbox" checked={stacked} onChange={(e) => stack(e.target.checked)} />
          {t('Stack vertically')}
        </label>
        <label>
          <input type="checkbox" checked={dark} onChange={(e) => setDark(e.target.checked)} />
          {t('Dark composition')}
        </label>
      </div>
      <label>
        {t('Edit instance')}
        <select
          aria-label={t('Edit instance')}
          value={active}
          onChange={(e) => setActive(Number(e.target.value))}
        >
          {items.map(({ doc }, i) => (
            <option key={i} value={i}>
              {i + 1} · {doc.name} · {doc.file}
            </option>
          ))}
        </select>
      </label>
      <div className="organize-actions">
        <button type="button" disabled={active === 0} onClick={() => move(-1)}>
          {t('Move earlier')}
        </button>
        <button type="button" disabled={active === items.length - 1} onClick={() => move(1)}>
          {t('Move later')}
        </button>
        <button
          type="button"
          onClick={() => {
            setItems(items.filter((_, i) => i !== active));
            setActive(Math.max(0, active - 1));
          }}
        >
          {t('Remove from composition')}
        </button>
      </div>
      <label>
        {t('Instance text')}
        <input
          maxLength={1024}
          value={item.text}
          onChange={(e) => update({ text: e.target.value })}
        />
      </label>
      <PlaygroundControls
        composed
        controls={previews[active].model.controls}
        change={(name, value) => update({ labels: new Map(item.labels).set(name, value) })}
      />
      <code>{previews[active].model.example}</code>
    </section>
  );
}
