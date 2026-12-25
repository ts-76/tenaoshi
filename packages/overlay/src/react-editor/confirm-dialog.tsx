import { useEffect, useId, useRef } from 'react';
import { toi, type ToiProps } from '@praha/toi';
import { Button } from '@astryxdesign/core/Button';
import { useMessages } from './language.js';
import './confirm-dialog.css';

interface Confirmation {
  /** Translated question. */
  question: string;
  /** Translated verb for the button that accepts, such as "Reject". */
  action: string;
  /** Extra text shown as is, such as a source location. */
  detail?: string;
}

function ConfirmDialog({ resolve, question, action, detail }: ToiProps<boolean> & Confirmation) {
  const t = useMessages();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const actions = useRef<HTMLElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    // Enter accepts, as in a browser confirm. Escape closes without a return value.
    actions.current?.querySelector<HTMLElement>('button:last-of-type')?.focus();
  }, []);

  return (
    <dialog
      ref={dialog}
      role="alertdialog"
      // Canvas shortcuts skip events from inside a modal marked this way.
      aria-modal="true"
      className="staged-dialog confirm-dialog"
      aria-labelledby={id}
      // Closing before the promise settles lets the browser return focus to the control that asked.
      onClose={() => resolve(dialog.current?.returnValue === 'accept')}
    >
      <div className="confirm-dialog-body">
        <p id={id}>{question}</p>
        {detail && <code>{detail}</code>}
      </div>
      <footer ref={actions}>
        <Button
          size="sm"
          variant="ghost"
          label={t('Cancel')}
          onClick={() => dialog.current?.close()}
        />
        <Button
          size="sm"
          variant="primary"
          label={action}
          onClick={() => dialog.current?.close('accept')}
        />
      </footer>
    </dialog>
  );
}

/**
 * Asks in the editor's own dialog. Unlike `window.confirm`, the page keeps running while it is open:
 * after awaiting, act on a value that carries its revision, or check the state again.
 */
export function confirmAction(confirmation: Confirmation): Promise<boolean> {
  // toi needs randomUUID, which browsers hide from a remote editor opened over plain HTTP.
  if (typeof crypto.randomUUID !== 'function')
    return Promise.resolve(
      window.confirm([confirmation.question, confirmation.detail].filter(Boolean).join('\n')),
    );
  return toi(ConfirmDialog, confirmation);
}
