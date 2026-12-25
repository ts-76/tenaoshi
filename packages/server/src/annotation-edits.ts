import { SourceError, type AnnotationFileChange } from '@tenaoshi/core';
import { contentDigest } from './mutation-service.js';

// Treat the entire region between the first and last difference as one edit.
// This deliberately rejects interleaved edits instead of guessing dependencies.
function span(base: string, change: AnnotationFileChange) {
  const { content, annotationId } = change;
  let start = 0;
  while (start < base.length && base[start] === content[start]) start++;
  let end = base.length;
  let nextEnd = content.length;
  while (end > start && nextEnd > start && base[end - 1] === content[nextEnd - 1]) {
    end--;
    nextEnd--;
  }
  return { start, end, text: content.slice(start, nextEnd), annotationId };
}

export function sharedReplacement(
  base: string,
  changes: AnnotationFileChange[],
  applied: Set<string>,
  selected: Set<string>,
  hasPriorProposal = false,
) {
  const digest = contentDigest(base);
  if (changes.some((change) => !change.annotationId || change.expectedDigest !== digest))
    throw new SourceError(
      'STALE_DIGEST',
      'Use the same original revision for all independent edits to ' + changes[0].file,
    );
  const edits = changes.map((change) => span(base, change)).sort((a, b) => b.start - a.start);
  for (let i = 1; i < edits.length; i++) {
    const left = edits[i],
      right = edits[i - 1];
    if (
      left.end > right.start ||
      left.start === right.start ||
      (left.end === right.start && right.start === right.end)
    )
      throw new Error(
        'Overlapping changes in ' +
          changes[0].file +
          (hasPriorProposal
            ? '. This batch already contains independent proposals. Report outstanding results as needs_review without changes. Ask the user to leave the overlapping proposal unapplied and submit both notes as follow-ups in a new batch for one combined replacement without annotation IDs.'
            : '. Submit one combined replacement without annotation IDs for atomic approval.'),
      );
  }
  // Reconstruct the exact revision expected after earlier approvals. Never
  // use the live file as a fresh base, since it may contain unrelated edits.
  function render(includeSelected: boolean) {
    let output = base;
    for (const edit of edits) {
      if (
        edit.annotationId &&
        (applied.has(edit.annotationId) || (includeSelected && selected.has(edit.annotationId)))
      )
        output = output.slice(0, edit.start) + edit.text + output.slice(edit.end);
    }
    return output;
  }
  return {
    file: changes[0].file,
    expectedDigest: contentDigest(render(false)),
    content: render(true),
  };
}
