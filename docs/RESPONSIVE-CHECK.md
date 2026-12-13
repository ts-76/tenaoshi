# Check responsive edits in an existing React app

Use a disposable copy of the app with its current source and assets. Keep
the app and editor running from that copy throughout the check. A separate
browser tab can reload the app without resetting the editor's Undo history.

## Setup

1. Follow the [local installation instructions](INSTALL.md). Run the Vite
   app with source stamping enabled. For a standalone editor, use
   `tenaoshiSourceStamping({ editor: false })` and run
   `pnpm exec tenaoshi <app-port>` in the app directory.
2. Pick two elements with the same class, such as header and footer logos.
   Use a literal width in the base rule and a different one in a narrower
   media query. Check that no other matching rule changes the width.
   Record both initial values, the breakpoint and the original file contents.
3. Find a list rendered from one JSX expression. Choose a text element in
   the second item so the test distinguishes it from its siblings.

For a small reproduction, use the [React sample](../examples/first-edit),
render a second button with the same class and a different label, and add
`@media (max-width: 600px) { .card { width: 160px; } }` after the base rule.
Use the sample's own widths for the steps below. Check repeated JSX separately
on a page with a list.

## Procedure and observed results

The observations below are from Chromium on a local React 19 and Void 1.12
guide app with Tenaoshi at `c34f130`. The app used a standalone editor and
its existing Vite adapter for Worker rendering. The adapter forwards the
source transform and guards browser-only hot reload code when no window
exists. The app is external to this repository.

1. In Instant mode, select the edge of the header logo, outside its nested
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
