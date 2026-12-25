# Visual regression checks

The Visual regression workflow compares the bundled editor in Chromium on an x64 Ubuntu 24.04 runner. It runs the existing acceptance scripts against generated projects and the checked-in first-edit example. Those scripts still verify source saves, reloads, and Undo.

| Baseline                              | Checkpoint                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------- |
| `first-edit-en-light`                 | English editor after the first CSS width edit persists across reload            |
| `boards-dark`                         | Dark editor with light and dark preview boards configured independently         |
| `narrow-ja-dark`                      | Japanese dark editor with a 320 px viewport and the staged source diff open     |
| `hmr-recovered`                       | Preview shows the new CSS width after a failed hot update and subsequent repair |
| `proposal-ja`                         | Japanese review of a synthetic agent proposal                                   |
| `proposal-applied`, `proposal-undone` | Editor and preview after applying and undoing the proposal, with source checks  |

Chromium comes from the Playwright version in the lockfile. The workflow installs Liberation and Noto CJK and logs the selected fonts. Captures wait for the checkpoint's browser assertions, frame fonts, and two rendering frames. They use CSS pixels, UTC, a fixed date, disabled animations, and a hidden caret. Machine-specific inspector paths and native overlay scrollbars are suppressed during capture.

The Ubuntu captures use a color threshold and differing-pixel budget of zero because independent captures matched exactly. Local macOS captures use a 0.005 color threshold for one-level Chromium compositor rounding. They allow up to 40 differing pixels for `boards-dark` and eight for `proposal-ja` after repeated captures showed up to 32 and five varying toolbar pixels respectively. The remaining checkpoints allow zero differing pixels above the color threshold.

## Reproduce and review a baseline update

On x64 Ubuntu 24.04, install the locked dependencies, build, and run the same test as CI.

```sh
vp install --frozen-lockfile
vp run build
vp exec playwright install --with-deps chromium
sudo apt-get install -y fonts-liberation fonts-noto-cjk
vp exec playwright test --config scripts/visual-regression.config.mjs
```

If an appearance change is intentional, inspect the expected, actual and diff PNGs in the failed run. On the CI-equivalent environment, rerun the affected fixture with `--grep <fixture> --update-snapshots changed`. Commit the reviewed images in `scripts/visual-baselines/linux/` with the change and explain each intended visual difference in the PR. Rerun the comparison before requesting review. Local runs on other systems use separate snapshot paths for debugging.

## Read a failure

Download the `visual-regression-<run attempt>` artifact. Outputs are grouped by fixture and Playwright retry so the initial failure is available even if the retry passes.

- For an image mismatch, open the expected, actual and diff PNGs.
- For an acceptance failure, open `acceptance/steps.json` to see the last stage, completed stage durations, and allowlisted console and connection event types. View the active page in `failure.png` and open its `trace.zip` with `vp exec playwright show-trace <path>` when present.
- For a child process that reached the runner deadline, `acceptance/runner.json` records `child-timeout`, the measured child runtime, the limit, and the last entered stage. The stage remains marked `running` in `steps.json` because the child exited before it could report a duration.

The workflow retains artifacts for seven days. Tracing is opt-in and limited to the synthetic scenarios. The runner omits arbitrary console text, URLs and stacks from its diagnostic log, disables trace source collection, and forwards a small allowlist of environment variables. Traces still contain browser activity and DOM snapshots from these fixtures. Keep real project files, credentials, and personal data out of captured fixtures.

Use the workflow's manual `shift` or `timeout` probe to verify diagnostics. Both target Project Health and affect the first attempt only. The shift adds 16 px to the header's left margin. The timeout waits for a deliberately absent fixture marker. The retry runs normally. The workflow fails on a flaky result so that the first-attempt artifact is uploaded.
