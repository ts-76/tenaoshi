import { motionUtility } from '@tenaoshi/core';
import { SourceDiff } from './staged-controls.js';
import { useMessages, detailError } from './language.js';
import { useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import type { EditorSession } from './session.js';
import { canInsert, type EditorSnapshot, type Selection } from './editor-model.js';
import './motion-editor.css';

type Options = Awaited<ReturnType<EditorSession['motionOptions']>>;
function motionTargetKey(option: Options[number]) {
  return JSON.stringify([option.file, option.source, option.selector, option.entry]);
}

// The cascade can contain several rules for one writable animation target.
function distinctTargets(options: Options) {
  const targets = new Map<string, Options[number]>();
  for (const option of options) {
    const key = motionTargetKey(option);
    if (!targets.has(key)) targets.set(key, option);
  }
  return [...targets.values()];
}

const labels: Record<string, string> = {
  'tenaoshi-fade-in': 'Fade in',
  'tenaoshi-rise-in': 'Rise in',
  'tenaoshi-pulse': 'Pulse',
};
function canEditMotion(snapshot: EditorSnapshot) {
  return (
    canInsert(snapshot) &&
    !snapshot.stagedMode &&
    snapshot.sourceReady &&
    snapshot.selectedIds.length === 1 &&
    !snapshot.selectionLocked
  );
}
function validEntryRange(start: string, end: string) {
  return (
    start !== '' &&
    end !== '' &&
    Number.isInteger(+start) &&
    Number.isInteger(+end) &&
    +start >= 0 &&
    +start < +end &&
    +end <= 100
  );
}
function canSaveMotion(option: Options[number] | undefined, error: string, duration: number) {
  if (!option || (error && !option.version)) return false;
  return Number.isInteger(duration) && duration >= 100 && duration <= 60000;
}

export function MotionEditor({
  editor,
  snapshot,
}: {
  editor: EditorSession;
  snapshot: EditorSnapshot;
}) {
  const t = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, select] = useState<Selection>();
  const [options, list] = useState<Options>([]);
  const [index, choose] = useState(0);
  const [name, rename] = useState('');
  const [duration, time] = useState('');
  const [scroll, trigger] = useState(false);
  const [start, setStart] = useState('0');
  const [end, setEnd] = useState('100');
  const invalidRange = scroll && !validEntryRange(start, end);
  const [loop, repeat] = useState(false);
  const [easing, ease] = useState('ease-out');
  const [error, fail] = useState('');
  const [busy, pending] = useState(false);
  const option = options[index];
  const [diff, review] = useState<Awaited<ReturnType<EditorSession['previewMotion']>>>();
  const draftKey = JSON.stringify([index, name, duration, loop, easing]);
  const [reviewed, mark] = useState('');
  const ready = !!diff && reviewed === draftKey;
  function reset(items: Options, i: number) {
    review(undefined);
    choose(i);
    const entry = items[i];
    rename(entry.current?.name ?? entry.available[0]);
    time(String(entry.current?.duration ?? 600));
    trigger(!!entry.current?.range);
    setStart(String(entry.current?.range?.start ?? 0));
    setEnd(String(entry.current?.range?.end ?? 100));
    repeat(entry.current?.loop ?? false);
    ease(entry.current?.easing ?? 'ease-out');
  }
  async function open() {
    const layer = snapshot.selection;
    if (!layer) return;
    select(layer);
    review(undefined);
    list([]);
    fail('');
    pending(true);
    dialog.current?.showModal();
    try {
      const items = distinctTargets(await editor.motionOptions(layer));
      list(items);
      reset(items, 0);
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    } finally {
      pending(false);
    }
  }
  async function save() {
    if (!target || !option) return;
    pending(true);
    try {
      const settings = {
        duration: Number(duration),
        name,
        loop: !scroll && loop,
        easing,
        ...(scroll ? { range: { start: +start, end: +end } } : {}),
      };
      if (option.version && !ready) {
        review(await editor.previewMotion(target, option, settings));
        mark(draftKey);
        return;
      }
      await editor.saveMotion(target, option, settings);
      dialog.current?.close();
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    } finally {
      pending(false);
    }
  }
  if (!snapshot.selection) return null;
  return (
    <div className="image-launch">
      <Button
        label={t('Animation')}
        size="sm"
        variant="secondary"
        onClick={open}
        isDisabled={!canEditMotion(snapshot)}
      />
      <dialog
        ref={dialog}
        className="staged-dialog motion-editor"
        aria-label={t('CSS animation')}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <header>
          <strong>{t('CSS animation')}</strong>
        </header>
        <div className="motion-fields" onChange={() => fail('')}>
          {busy && !option && <span>{t('Reading animation sources…')}</span>}
          {error && <div role="alert">{detailError(error)}</div>}
          {option && (
            <>
              <label>
                {t('Apply to')}
                <select value={index} onChange={(e) => reset(options, Number(e.target.value))}>
                  {options.map((o, i) => (
                    <option key={motionTargetKey(o)} value={i}>
                      {o.selector} · {o.file.split('/').pop()}
                    </option>
                  ))}
                </select>
              </label>
              <MotionDestination
                option={option}
                source={target?.source ?? ''}
                name={name}
                duration={Number(duration)}
                easing={easing}
                loop={loop}
              />
              <Keyframes option={option} name={name} rename={rename} />
              <label>
                {t('Duration (ms)')}
                <input
                  type="number"
                  min="100"
                  max="60000"
                  value={duration}
                  onChange={(e) => time(e.target.value)}
                />
              </label>
              <label>
                {t('Easing')}
                <select value={easing} onChange={(e) => ease(e.target.value)}>
                  {['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out'].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              {!option.version && (
                <label>
                  {t('Scroll into view')}
                  <input
                    type="checkbox"
                    checked={scroll}
                    onChange={(e) => trigger(e.target.checked)}
                  />
                </label>
              )}
              {scroll ? (
                <EntryRange
                  start={start}
                  end={end}
                  setStart={setStart}
                  setEnd={setEnd}
                  invalidRange={invalidRange}
                />
              ) : (
                <label>
                  {t('Loop')}
                  <input
                    type="checkbox"
                    checked={loop}
                    onChange={(e) => repeat(e.target.checked)}
                  />
                </label>
              )}
              <small>
                {t(
                  'Use Preview in the toolbar to play. Motion stays off while editing and when reduced motion is requested.',
                )}
              </small>
              {option.version && ready && <SourceDiff files={diff} />}
            </>
          )}
        </div>
        <MotionActions
          busy={busy}
          ready={ready}
          version={option?.version}
          valid={!invalidRange && canSaveMotion(option, error, Number(duration))}
          cancel={() => dialog.current?.close()}
          save={save}
        />
      </dialog>
    </div>
  );
}

function MotionDestination({
  option,
  source,
  name,
  duration,
  easing,
  loop,
}: {
  option: Options[number];
  source: string;
  name: string;
  duration: number;
  easing: string;
  loop: boolean;
}) {
  const t = useMessages();
  return option.version ? (
    <small>
      {option.version === 3 ? 'theme.extend.animation + theme.extend.keyframes' : '@theme'} ·{' '}
      {option.source}
      <br />
      {t(
        'Add {0} to {1}',
        'motion-safe:animate-' + motionUtility({ name, duration, easing, loop }, option.existing),
        source,
      )}
    </small>
  ) : (
    <small>
      {t(
        option.count === 1
          ? '{0} matching element on this page.'
          : '{0} matching elements on this page.',
        option.count,
      )}{' '}
      {t('Other pages using this class also change.')}
    </small>
  );
}

function Keyframes({
  option,
  name,
  rename,
}: {
  option: Options[number];
  name: string;
  rename: (value: string) => void;
}) {
  const t = useMessages();
  const authored = new Set(option.authored);
  return (
    <label>
      {t('Keyframes')}
      <select value={name} onChange={(e) => rename(e.target.value)}>
        {option.available.map((key) => (
          <option key={key} value={key}>
            {authored.has(key) ? '@keyframes ' + key : t(labels[key])}
          </option>
        ))}
      </select>
    </label>
  );
}

function EntryRange({
  start,
  end,
  setStart,
  setEnd,
  invalidRange,
}: {
  start: string;
  end: string;
  setStart: (value: string) => void;
  setEnd: (value: string) => void;
  invalidRange: boolean;
}) {
  const t = useMessages();
  return (
    <>
      <label>
        {t('Entry start (%)')}
        <input
          type="number"
          min={0}
          max={99}
          value={start}
          onChange={(e) => setStart(e.target.value)}
        />
      </label>
      <label>
        {t('Entry end (%)')}
        <input
          type="number"
          min={1}
          max={100}
          value={end}
          onChange={(e) => setEnd(e.target.value)}
        />
      </label>
      {invalidRange && (
        <span role="alert">
          {t('Enter whole percentages from 0 to 100. The start must be earlier than the end.')}
        </span>
      )}
      <small>
        {CSS.supports('(animation-timeline: view()) and (animation-range: entry 0% entry 100%)')
          ? t('Save and scroll in Preview to scrub the animation in either direction.')
          : t('Scroll animations are unavailable in this browser. Content stays visible.')}
      </small>
    </>
  );
}

function MotionActions({
  busy,
  ready,
  version,
  valid,
  cancel,
  save,
}: {
  busy: boolean;
  ready: boolean;
  version: Options[number]['version'];
  valid: boolean;
  cancel: () => void;
  save: () => void;
}) {
  const t = useMessages();
  return (
    <footer>
      <Button
        label={t('Cancel')}
        variant="secondary"
        size="sm"
        isDisabled={busy}
        onClick={cancel}
      />
      <Button
        label={version && !ready ? t('Review changes') : t('Save animation')}
        size="sm"
        isDisabled={busy || !valid}
        onClick={save}
      />
    </footer>
  );
}
