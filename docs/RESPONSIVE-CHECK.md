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
