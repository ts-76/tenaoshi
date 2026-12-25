# From layer selection to Undo

Open **What's New → Help → Start first edit guide** in your project, or start the guide
from the banner in `tenaoshi playground`. Review the save destination and diff before
applying. The guide's Undo checks that its save is still the latest history entry.

The comparison starts at `47db342`. Both paths edit the same React element in the
[editor acceptance fixture](../scripts/editor-improvements-acceptance.mjs).
The editor window changes size while the app stays on its Desktop board.

| Task               | Before                                                                                                                           | Current workflow                                                                                                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Find the selection | A new filter can hide the selected row. Clearing the filter may leave a parent collapsed.                                        | Use **Find selected layer** to clear the filter, expand the path and focus the selected row. **Layer options** can keep the lock and visibility buttons visible.                    |
| Check a width edit | **Edit in** shows a general target. Expand **Property details** to see which rule supplies the width and where the edit will go. | The collapsed summary names the inspected property (initially Width), source and destination. For a CSS rule, expand it and use **Check impact** to inspect matches before editing. |
| Review a draft     | Enter a width in **Staged** mode, then return to the header for **Review changes**.                                              | The header groups draft review, history and Undo/Redo. Switch panels if needed. The review count stays available and Undo remains disabled until the draft is applied or discarded. |
| Restore the source | After applying, find Undo in the bottom canvas toolbar.                                                                          | Use **Undo** next to **History** in the header. The keyboard shortcut still works.                                                                                                  |

## Repeat the check

Run `vp run build` and `vp run test:hosted` with Playwright Chromium installed.
The editor fixture runs the following sequence in Japanese and English at
320, 600 and 1500 CSS pixels.

1. In Layers search for **Static child** and press Enter. Filter for **Receiver** and return with **Find selected layer**. Check keyboard focus and toggle the persistent visibility of the layer controls.
2. In Properties check that the width summary identifies the source, save destination in `app.css` and shared rule. A shared rule can affect other matches. The summary does not count them.
3. Select **Staged**, replace 180 with 201 and press Enter. Switch from Properties to Layers and back. The selection must remain and the file must still contain 180px.
4. Open **Review changes** with Enter. Check the 201px diff, apply it, then use Undo. The test compares the entire CSS file after both writes and checks that header controls fit.

The existing impact checks also cover multiple matches and a second JSX file.
This sequence checks browser behavior, not task completion time or a user study.
