# Check responsive edits in an existing React app

Use a disposable copy of the app with its current source and assets. Keep
the app and editor running from that copy throughout the check. A separate
browser tab can reload the app without resetting the editor's Undo history.

## Reproduce all five checks with the React sample

Follow [Install Tenaoshi](INSTALL.md#try-a-first-edit) through the
`pnpm add -D` step in a fresh copy of the [React sample](../examples/first-edit).
Before starting Vite, replace the entire contents of the following two files
in the copy. Keep the sample's Vite plugin and HTML entry unchanged.

**App.jsx**

```jsx
import React from 'react';
import { createRoot } from 'react-dom/client';
import './card.css';

function App() {
  return (
    <>
      <header>
        <span className="brand-mark">A</span>
      </header>
      <main>
        {[1, 2, 3, 4, 5, 6].map((id) => (
          <article key={id}>
            <p className="exercise-description">Description {id}</p>
          </article>
        ))}
      </main>
      <footer>
        <span className="brand-mark">B</span>
      </footer>
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
```

**card.css**

```css
.brand-mark {
  display: block;
  width: 37px;
  background: lavender;
}
.exercise-description {
  margin: 8px;
}
@media (max-width: 600px) {
  .brand-mark {
    width: 32px;
  }
}
```

Run `cp card.css card.css.before` and `pnpm run dev`. Open the printed
**Editor** URL and the Vite app's **Local** URL at `/` in separate Chromium
tabs. Use the editor for selection, edits and Undo. Use the app tab with
DevTools' responsive viewport for the reload check. The sample uses Vite
directly and needs no Worker or standalone server.

In the procedure below, use A for the header logo, B for the footer logo,
and **Description 2** for the second card. Run `diff -u card.css.before card.css`
after saving and `cmp card.css.before card.css` after Undo in another terminal
in the sample directory. Stop Vite with Ctrl+C when finished.

## Original site check

The original check used Tenaoshi `c34f130` and a local React 19 / Void 1.12
guide at `/` (base commit `f2f7c69` plus local edits to `pages/index.tsx` and
`pages/style.css`). The exact working copy is external to this repository.
The shared rule was `.brand-mark` in `pages/style.css` and the repeated
paragraphs used `.exercise-description`.

In the isolated guide copy, the Vite plugins were `voidPlugin()`,
`voidReact({ react: { compiler: true } })` and a development-only adapter
for `tenaoshiSourceStamping({ editor: false })`. The adapter forwarded
`name`, `enforce`, `configResolved` and the ordered transform. It guarded
the transform's browser-only HMR condition with `typeof window !== "undefined"`
for Worker rendering. With the built checkout linked as `tenaoshi`, the
two terminals ran `vp dev --host 127.0.0.1 --port 5183 --strictPort` and
`PORT=7787 node ../tenaoshi/dist/cli.js 5183` from the guide copy.

## Procedure and observed results

Both the guide and the React sample above produced the following results in Chromium.

1. In Instant mode, select the edge of the header logo, outside any nested
   icon. Change the viewport without reselecting the element. Compare
   **Width**, **Edit styles in** and the rendered width.

   | Viewport       | Initial width | Automatic destination |
   | -------------- | ------------- | --------------------- |
   | Desktop        | 37px          | Base                  |
   | Tablet (768px) | 37px          | Base                  |
   | Mobile (390px) | 32px          | max-width: 600px      |

2. On Mobile, enter 34 in **Width** and press Enter. Compare the stylesheet
   with the original. Only the width in the existing media rule changed.
   Both logos rendered at 34px because they share the rule.
3. Reload the app in the separate tab. Test the exact boundary and the next
   pixel above it. The header logo measured 34px at 390px and 600px, then
   37px at 601px, 768px and 1440px.
4. Click **Undo** in the original editor. Compare the entire stylesheet with
   the original bytes. The file matched and the mobile logo returned to 32px.
5. Select the second card's description. Exactly one description out of six
   showed the selection marker. The destination was the shared base class.
   A single selection does not make a shared CSS rule local to one item.

This checks one plain CSS layout. It does not establish that a change is
isolated across routes or that dynamic styles and other frameworks behave
the same way. Record those separately when extending coverage.

## Combined editing regression (#115)

Run the following from a checkout with Node.js 24 and the repository's pnpm
version. The fixed React fixture runs in CI before the separate capture suite.

```sh
vp install --frozen-lockfile
vp exec playwright install chromium
vp run build
vp run test:combined
```

For the external site, use a trusted local copy of the Cloudflare guide from
the original check with its dependencies installed. This is an optional
integration check for that specific project. The automated sample requires
no access to the external repository.

```sh
node scripts/combined-editing-acceptance.mjs /path/to/cloudflare-guide
```

The script exports the guide's committed HEAD into a temporary directory,
copies its installed dependencies and switches the Vite adapter in the copy
to the local Tenaoshi build. It runs the project's development configuration.
Uncommitted edits, server state and the original working tree stay outside
the test. Both modes use a separate app and editor on loopback, one Chromium
session, English labels and a 1500 × 1000 editor window.

### Reproduction and expected checkpoints

1. Select the header's first `.brand-mark` in Layers. Both marks start at
   37px. Switch to Mobile (390px). The same row stays selected, both marks
   measure 32px and Check impact reports two matches. Neither file changes.
2. Press Shift+Right on the right resize handle. Both mobile marks reach
   42px. Compare the entire stylesheet. Only the mobile rule changes, with
   width 42px and fixed flex sizing (grow 0, basis auto, shrink 0). On
   Desktop both marks remain 37px and Properties returns to Base.
3. Without reselecting, insert an existing public image with alt text
   `Inserted mark`. Verify it decodes in the header and is absent from the
   footer. Reload the editor, check both files and switch back to Mobile.
   Undo once to restore the JSX, then again to restore the original CSS.
4. Repeat the mobile resize in Staged mode. Review the 42px diff and discard.
   Before resizing again, verify that **Review changes** disappears and
   **Writeback mode** becomes available. Closing the dialog alone leaves
   the draft intact. Repeat and apply. Check the same controls, both files
   and the rendered widths after each action.
5. Append a CSS comment outside the editor in the temporary copy. Undo
   must report a conflict and preserve the complete external edit.

### Recorded run

Tenaoshi base `0afacd6`, Node.js 24.24.0, Chromium, React 19.3.1.
The guide used Void 1.12.0 at `f2f7c692aca7032719694a72d171d5dcfe246c6a`
with its existing `cloud-workshop-blue.webp`. The fixture uses a one-pixel
PNG. Both runs passed all five checkpoints. An initial fixture assumed a
width-only change. Matching the guide's flex parent reproduced the extra
sizing declarations and the test now checks all four explicitly.

The draft-clear check also passed on guide revision `d215301` and the fixed
sample. As a negative control, substitute **Close** for **Discard changes**
in a temporary copy of the sample test. The earlier test passed all five
checkpoints. The current test stops before the second resize because
**Review changes** remains present.

On failure, record the last PASS line, failing assertion, both revisions
and which run failed. Repeat that command in a fresh copy. A missing app
dependency is a setup failure. A wrong rule, unexpected file change or
lost selection is an editing regression. Track capture timeouts separately
under #103. This check never captures the screen.
