import type { EditorSnapshot } from './editor-model.js';

export function sourceCommandBlock(snapshot: EditorSnapshot) {
  if (snapshot.connection !== 'ready') return 'Connect to Tenaoshi first.';
  if (snapshot.saving) return 'Wait for the current save to finish.';
}

export function insertCommandBlock(snapshot: EditorSnapshot) {
  const blocked = sourceCommandBlock(snapshot);
  if (blocked) return blocked;
  if (snapshot.firstEditActive) return 'Finish or skip the first edit guide first.';
  if (snapshot.hasDraft) return 'Apply or discard staged changes first.';
  if (snapshot.interacting) return 'Exit interaction mode first.';
  if (!snapshot.previewReady) return 'Wait for the preview to load.';
}

export function historyCommandBlock(snapshot: EditorSnapshot, action: 'undo' | 'redo') {
  const blocked = sourceCommandBlock(snapshot);
  if (blocked) return blocked;
  if (snapshot.firstEditActive) return 'Finish or skip the first edit guide first.';
  if (snapshot.hasDraft) return 'Apply or discard staged changes first.';
  if (snapshot.interacting) return 'Exit interaction mode first.';
  // Undo and Redo use the server's revision-checked history, so an ordinary
  // iframe navigation does not need to finish before restoring source.
  if (snapshot.previewIssue) return 'Wait for the preview to load.';
  if (action === 'undo' && !snapshot.canUndo) return 'There is no change to undo.';
  if (action === 'redo' && !snapshot.canRedo) return 'There is no change to redo.';
}

export function stagedReviewBlock(snapshot: EditorSnapshot) {
  if (!snapshot.hasDraft) return 'There are no staged changes to review.';
  if (snapshot.firstEditActive) return 'Review the draft from the first edit guide.';
}
