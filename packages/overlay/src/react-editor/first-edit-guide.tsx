import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '@astryxdesign/core/Button';
import type { HistoryReceipt } from '@tenaoshi/core';
import type { EditorConfig } from '../editor-html.js';
import type { EditorSnapshot } from './editor-model.js';
import { notice, useLanguage } from './language.js';
import type { EditorSession } from './session.js';
import './first-edit-guide.css';

const messages = {
  en: {
    help: 'Help',
    close: 'Close',
    title: 'First edit guide',
    playground: 'Playground sample',
    project: 'Project files',
    intro:
      'Practice choosing a layer, changing a value, reviewing the source diff, and undoing the save.',
    start: 'Start first edit guide',
    resume: 'Resume first edit guide',
    restart: 'Run first edit guide again',
    skip: 'Skip guide',
    skipDraft: 'Skip and discard guide draft',
    finish: 'Close guide',
    draft: 'Apply or discard your existing draft, then start the guide.',
    connecting: 'Wait for Tenaoshi and the preview to connect.',
    interaction: 'Exit interaction mode to select a layer.',
    select: 'Select a layer on the canvas or in Layers.',
    single: 'Select one layer for this edit.',
    locked: 'Select an unlocked layer.',
    shared: 'Choose a layer with its own source.',
    unavailable: 'If the source stays unavailable, choose another layer.',
    change: 'Change a value in Properties. If Width is unavailable, try another property or layer.',
    properties: 'Open Properties',
    destination: 'Check where the change will be saved.',
    inspect: 'Check save destination',
    preparing: 'Reading save destination…',
    review: 'Review guided diff',
    destinations: 'Save to',
    compare: 'Compare the diff and check which layers the change can affect.',
    recover: 'Review the draft to see what needs to change before it can be applied.',
    conflict:
      'Discard the guide draft to edit the current source, or keep it to read the diff again.',
    noChange: 'The draft matches the source. Change the value or discard the draft.',
    discard: 'Discard guide draft',
    confirm: 'Check the files and affected layers before applying this diff.',
    applySample: 'Apply to sample files',
    applyProject: 'Apply to project files',
    saved: 'The reviewed edit was saved. Undo it to finish the guide.',
    undo: 'Undo guided edit',
    history: 'The history changed after this save. Close the guide and review Session history.',
    done: 'The guided edit was undone.',
  },
  ja: {
    help: 'ヘルプ',
    close: '閉じる',
    title: '初回編集ガイド',
    playground: 'Playground のサンプル',
    project: 'プロジェクトのファイル',
    intro: 'レイヤーを選んで値を変更し、ソースの差分を確認してから保存と取り消しを試せます。',
    start: '初回編集ガイドを開始',
    resume: '初回編集ガイドを再開',
    restart: '初回編集ガイドをもう一度実行',
    skip: 'ガイドをスキップ',
    skipDraft: 'ガイドの下書きを破棄してスキップ',
    finish: 'ガイドを閉じる',
    draft: '既存の下書きを適用または破棄してから、ガイドを開始してください。',
    connecting: 'Tenaoshi とプレビューの接続を待ってください。',
    interaction: '操作モードを終了してからレイヤーを選んでください。',
    select: 'キャンバスかレイヤーパネルでレイヤーを選んでください。',
    single: '編集するレイヤーを1つ選んでください。',
    locked: 'ロックされていないレイヤーを選んでください。',
    shared: 'ソースを共有していないレイヤーを選んでください。',
    unavailable: 'ソースを読み込めない場合は、別のレイヤーを選んでください。',
    change:
      'プロパティで値を変更してください。幅を編集できない場合は、別の項目かレイヤーを選んでください。',
    properties: 'プロパティを開く',
    destination: '変更の保存先を確認してください。',
    inspect: '保存先を確認',
    preparing: '保存先を確認しています…',
    review: 'ガイドの差分を確認',
    destinations: '保存先',
    compare: '差分を見て、影響を受けるレイヤーを確認してください。',
    recover: '下書きを確認し、適用できる状態にしてください。',
    conflict:
      '現在のソースを編集し直すには下書きを破棄してください。差分を見直す場合は下書きを保持できます。',
    noChange: '下書きとソースに差分がありません。値を変更するか、下書きを破棄してください。',
    discard: 'ガイドの下書きを破棄',
    confirm: '変更されるファイルとレイヤーを確認してから、差分を適用してください。',
    applySample: 'サンプルのファイルに適用',
    applyProject: 'プロジェクトのファイルに適用',
    saved: '確認した編集を保存しました。取り消すとガイドが完了します。',
    undo: 'ガイドで保存した編集を取り消す',
    history: '保存後に履歴が変わりました。ガイドを閉じてセッション履歴を確認してください。',
    done: 'ガイドで保存した編集を取り消しました。',
  },
};

type Progress = { status: 'new' | 'active' | 'paused' | 'done'; receipt?: HistoryReceipt };

function readProgress(key: string): Progress {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (saved?.status === 'done') return { status: 'done' };
    if (saved?.status === 'active' || saved?.status === 'paused') {
      const receipt = saved.receipt;
      return {
        status: saved.status,
        receipt:
          typeof receipt?.entryId === 'string' && typeof receipt.revision === 'string'
            ? { entryId: receipt.entryId, revision: receipt.revision }
            : undefined,
      };
    }
  } catch {
    // Continue in memory when storage is unavailable.
  }
  return { status: 'new' };
}

function activeStep(
  snapshot: EditorSnapshot,
  draft: ReturnType<EditorSession['staged']['getSnapshot']>,
  saved: boolean,
  historyChanged: boolean,
) {
  if (snapshot.connection !== 'ready' || !snapshot.previewReady) return 'connecting';
  if (saved) return historyChanged ? 'history' : 'saved';
  if (snapshot.interacting) return 'interaction';
  if (snapshot.selectedIds.length > 1) return 'single';
  if (!snapshot.selection) return 'select';
  if (snapshot.selectionLocked) return 'locked';
  if (snapshot.selection.sharedInstances !== 1) return 'shared';
  if (!snapshot.sourceReady) return 'unavailable';
  if (!draft.count) return 'change';
  const { review } = draft;
  if (review.status === 'loading') return 'preparing';
  if (review.status === 'idle' || review.status === 'stale') return 'destination';
  if (review.status !== 'ready' || review.conflict) return 'recover';
  return review.files.length ? 'compare' : 'noChange';
}

const startLabels = { new: 'start', active: 'resume', paused: 'resume', done: 'restart' } as const;

function guideHistoryChanged(snapshot: EditorSnapshot, receipt?: HistoryReceipt) {
  const currentEntry = snapshot.history?.stack[snapshot.history.currentIndex];
  return !!(
    snapshot.history &&
    (snapshot.history.revision !== receipt?.revision || currentEntry?.id !== receipt?.entryId)
  );
}

function guidePanel(
  snapshot: EditorSnapshot,
  draft: ReturnType<EditorSession['staged']['getSnapshot']>,
  progress: Progress,
  historyChanged: boolean,
  showCompletion: boolean,
  playground: boolean,
) {
  const active = !!draft.guide;
  const { receipt } = progress;
  const step = active
    ? activeStep(snapshot, draft, !!receipt, historyChanged)
    : progress.status === 'done'
      ? 'done'
      : 'intro';

  const exitLabel =
    progress.status === 'done' || (active && receipt)
      ? 'finish'
      : active && draft.count
        ? 'skipDraft'
        : 'skip';
  const files = active && draft.review.status === 'ready' ? draft.review.files : [];
  const activeElsewhere = !active && draft.count > 0;
  const show = active || showCompletion || (playground && progress.status === 'new');

  return { step, exitLabel, files, activeElsewhere, show } as const;
}

export function useFirstEditGuide({
  editor,
  snapshot,
  config,
  openReview,
  openProperties,
}: {
  editor: EditorSession;
  snapshot: EditorSnapshot;
  config: EditorConfig;
  openReview(): void;
  openProperties?: () => void;
}) {
  const text = messages[useLanguage()];
  const key = 'tenaoshi.first-edit.' + (config.workspaceId ?? location.pathname);
  const { staged } = editor;
  const draft = useSyncExternalStore(staged.subscribe, staged.getSnapshot);
  const [progress, setProgress] = useState(() => readProgress(key));
  const [undoFailed, setUndoFailed] = useState(false);
  const [showCompletion, setShowCompletion] = useState(false);
  const help = useRef<HTMLDialogElement>(null);
  const guideTitleId = useId();

  function remember(next: Progress) {
    setProgress(next);
    try {
      sessionStorage.setItem(key, JSON.stringify(next));
    } catch {
      // The current session still keeps its state.
    }
  }

  useEffect(() => {
    const saved = readProgress(key);
    if (saved.status === 'active') staged.startGuide(Boolean(saved.receipt));
  }, [key, staged]);

  const { receipt } = progress;
  const active = Boolean(draft.guide);
  const historyChanged = guideHistoryChanged(snapshot, receipt);
  const kind = config.playground ? text.playground : text.project;
  function start() {
    if (snapshot.saving || !staged.startGuide(Boolean(receipt))) return;
    editor.setInsertTool(null);
    setShowCompletion(false);
    setUndoFailed(false);
    remember({ status: 'active', receipt });
    help.current?.close();
  }

  function skip() {
    if (snapshot.saving || (active && !staged.stopGuide())) return;
    remember({ status: 'paused', receipt: historyChanged ? undefined : receipt });
  }

  async function undo() {
    if (!receipt) return;
    setUndoFailed(false);
    if (await editor.undoGuidedEdit(receipt)) {
      staged.stopGuide();
      remember({ status: 'done' });
      setShowCompletion(true);
    } else {
      setUndoFailed(true);
    }
  }

  const { step, exitLabel, files, activeElsewhere, show } = guidePanel(
    snapshot,
    draft,
    progress,
    historyChanged,
    showCompletion,
    !!config.playground,
  );
  return {
    openHelp: () => help.current?.showModal(),
    helpDialog: (
      <GuideHelp
        help={help}
        kind={kind}
        status={progress.status}
        active={active}
        activeElsewhere={activeElsewhere}
        saving={snapshot.saving}
        start={start}
      />
    ),
    panel: show && (
      <section className="first-edit-guide" aria-labelledby={guideTitleId}>
        <div className="first-edit-instruction">
          <h2 id={guideTitleId}>
            {text.title} <small>{kind}</small>
          </h2>
          <p role="status">{activeElsewhere ? text.draft : text[step]}</p>
          {files.length > 0 && (
            <p>
              {text.destinations} <code>{files.map(({ file }) => file).join(', ')}</code>
            </p>
          )}
          {undoFailed && snapshot.actionError && <p role="alert">{notice(snapshot.actionError)}</p>}
        </div>
        <div className="first-edit-actions">
          <GuideAction
            step={step}
            snapshot={snapshot}
            staged={staged}
            applying={draft.applying}
            activeElsewhere={activeElsewhere}
            start={start}
            undo={undo}
            openProperties={openProperties}
            openReview={openReview}
          />
          <Button
            label={text[exitLabel]}
            size="sm"
            variant="ghost"
            isDisabled={draft.applying || snapshot.saving}
            onClick={progress.status === 'done' ? () => setShowCompletion(false) : skip}
          />
        </div>
      </section>
    ),
    review: {
      kind,
      confirm: text.confirm,
      apply: config.playground ? text.applySample : text.applyProject,
      conflict: text.conflict,
      applied(saved: HistoryReceipt | void) {
        if (saved) remember({ status: 'active', receipt: saved });
      },
    },
  };
}

function GuideAction({
  step,
  snapshot,
  staged,
  applying,
  activeElsewhere,
  start,
  undo,
  openProperties,
  openReview,
}: {
  step: ReturnType<typeof activeStep> | 'intro' | 'done';
  snapshot: EditorSnapshot;
  staged: EditorSession['staged'];
  applying: boolean;
  activeElsewhere: boolean;
  start(): void;
  undo(): Promise<void>;
  openProperties?: () => void;
  openReview(): void;
}) {
  const text = messages[useLanguage()];
  switch (step) {
    case 'intro':
      return (
        <Button
          label={text.start}
          size="sm"
          isDisabled={snapshot.saving || activeElsewhere}
          onClick={start}
        />
      );
    case 'saved':
      return (
        <Button
          label={text.undo}
          size="sm"
          isDisabled={snapshot.saving || !snapshot.history || snapshot.interacting}
          onClick={() => void undo()}
        />
      );
    case 'change':
      return openProperties ? (
        <Button label={text.properties} size="sm" onClick={openProperties} />
      ) : null;
    case 'destination':
      return <Button label={text.inspect} size="sm" onClick={() => void staged.review()} />;
    case 'noChange':
      return <Button label={text.discard} size="sm" onClick={staged.discard} />;
    case 'compare':
    case 'recover':
      return <Button label={text.review} size="sm" isDisabled={applying} onClick={openReview} />;
    default:
      return null;
  }
}

function GuideHelp({
  help,
  kind,
  status,
  active,
  activeElsewhere,
  saving,
  start,
}: {
  help: React.RefObject<HTMLDialogElement | null>;
  kind: string;
  status: Progress['status'];
  active: boolean;
  activeElsewhere: boolean;
  saving: boolean;
  start(): void;
}) {
  const helpTitleId = useId();
  const text = messages[useLanguage()];
  return (
    <dialog ref={help} className="staged-dialog first-edit-help" aria-labelledby={helpTitleId}>
      <h2 id={helpTitleId}>{text.help}</h2>
      <p>
        <strong>{text.title}</strong> · {kind}
      </p>
      <p>{activeElsewhere ? text.draft : text.intro}</p>
      <footer>
        {!active && (
          <Button
            label={text[startLabels[status]]}
            size="sm"
            isDisabled={activeElsewhere || saving}
            onClick={start}
          />
        )}
        <Button
          label={text.close}
          size="sm"
          variant="ghost"
          onClick={() => help.current?.close()}
        />
      </footer>
    </dialog>
  );
}
