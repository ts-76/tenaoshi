# Instant and Staged edits

**Instant** saves supported edits to source. A drag or resize has a live canvas preview during the gesture and submits a source edit on release.

**Staged** holds supported changes in the editor. Use the Before/After control to compare the preview, **Review changes** to inspect the source diff, and **Apply changes** or **Discard** to finish. Actions that require a clean draft are unavailable while changes are staged.

Drag and resize use the selected style destination. Depending on the element, the editor can update a Tailwind utility, a StyleX declaration or an authored stylesheet rule. A gesture preview can use temporary browser styles. Source write-back uses a class or rule and can be refused if there is no writable destination or a competing cascade rule would win.

If the source digest changes while an edit is pending, the server can refuse the transaction with `STALE_DIGEST`. Select the element again against the current source before retrying.
