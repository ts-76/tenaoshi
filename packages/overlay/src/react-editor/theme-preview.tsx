import { useEffect, useState } from 'react';
import { resolveTokenRows, type TokenPlan, type DraftToken } from '@tenaoshi/token-discovery';
import type { EditorSession } from './session.js';
import { useMessages } from './language.js';
import './theme-preview.css';

export function ThemePreview({
  editor,
  plan,
  rows,
}: {
  editor: EditorSession;
  plan: TokenPlan;
  rows: DraftToken[];
}) {
  const t = useMessages();
  const [mode, setMode] = useState<'light' | 'dark'>();
  const [count, setCount] = useState(0);
  const [failed, setFailed] = useState(false);
  const active = !!mode;
  useEffect(() => {
    if (!active) return;
    const before = editor.getSnapshot();
    const unsubscribe = editor.subscribe(() => {
      const state = editor.getSnapshot();
      if (
        !state.previewReady ||
        state.previewDocumentId !== before.previewDocumentId ||
        state.previewPath !== before.previewPath ||
        state.previewSuffix !== before.previewSuffix
      )
        setMode(undefined);
    });
    return () => {
      unsubscribe();
      editor.clearThemePreview();
    };
  }, [editor, active]);
  useEffect(() => {
    if (!mode) return;
    const selectedMode = mode;
    const controller = new AbortController();
    setCount(0);
    setFailed(false);
    async function apply() {
      try {
        const variables = resolveTokenRows(plan, rows).flatMap((row) => {
          const value = row[selectedMode]?.value;
          if (!value) return [];
          if (value.startsWith('--') || value.startsWith('$')) throw Error('Unresolved token');
          return [{ name: row.name, value }];
        });
        const applied = await editor.previewTheme(variables, controller.signal);
        if (!controller.signal.aborted) setCount(applied);
      } catch {
        if (controller.signal.aborted) return;
        editor.clearThemePreview();
        setFailed(true);
      }
    }
    void apply();
    return () => controller.abort();
  }, [mode, rows, plan, editor]);
  return (
    <div className="theme-preview organize-actions">
      {(['light', 'dark'] as const).map((key) => (
        <button
          key={key}
          type="button"
          aria-pressed={mode === key}
          disabled={!rows.length}
          onClick={() => setMode(key)}
        >
          {t(key === 'light' ? 'Preview light' : 'Preview dark')}
        </button>
      ))}
      {mode && (
        <>
          <button type="button" onClick={() => setMode(undefined)}>
            {t('Stop theme preview')}
          </button>
          {failed ? (
            <span role="alert">
              {t('Cannot preview these values. Check the draft and preview connection.')}
            </span>
          ) : (
            count > 0 && <span role="status">{t('Previewing {0} tokens', count)}</span>
          )}
        </>
      )}
    </div>
  );
}
