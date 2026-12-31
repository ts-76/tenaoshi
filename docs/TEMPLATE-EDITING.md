# Template editing and review candidates

## What the fixtures verify

The transaction tests target a native button by source line and column. In all
four formats the inspector reads a literal class and inline declarations.
The writer saves literal text, class and style changes, and can move a static
inline declaration to a single authored class. Undo restores the original
source. The project-wide JSX inline scanner skips these template files.

| Source | Tested mapping                                | Boundary                                                                                         |
| ------ | --------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Vue    | Native element inside the SFC template        | Component tags get no stamp. Preserve bound styles. Refuse structural changes in v-if and v-for. |
| Svelte | Native element in markup                      | Leave namespaced tags alone. Preserve bound styles. Refuse structural changes in each blocks.    |
| Astro  | Native element at the stamped source position | Preserve bound styles. Refuse structural changes inside a map expression.                        |
| HTML   | Static page in a project without a framework  | A framework mount page gets no stamps. Reject ambiguous positions after HTML parser repairs.     |

Run `vp test src/__tests__/template-scope.test.ts` and the four
`src/__tests__/<format>-transactions.test.ts` suites for the fixture evidence.
These are source transactions. They do not establish a one-to-one mapping
between a live repeated row and a template node.

The [dashboard](DASHBOARD.md#current-coverage) also checks staged class creation
and external CSS width edits in Chromium. Svelte class directives retain control of
their own tokens. For example, a static class can be added beside `class:active`,
but adding `active` itself is refused. For HTML, the server checks the parsed
source before editing a target. A copied formatting element or a child moved out
of a table by the parser is unsafe. An implicit `tbody` alone does not block
a cell edit. This check cannot detect arbitrary DOM changes made by page scripts.

For [component styles](DASHBOARD.md#component-styles), select an existing rule in
the component file. For [dynamic bindings](DASHBOARD.md#dynamic-bindings), keep
the expression intact. Additional checks cover independent fixed classes and existing external
width or height beside a conditional color.

## Checking a selection

Open **Unavailable edits** in the inspector for the selected element. The
inspector reads restrictions for text, class, style, insertion, deletion and
movement with the style sources. An available action can still require a
specific destination, compatible parent, approval or a current file revision.
For example, a static heading in a document containing a table and a script
can have editable text even though structural changes are unavailable.

The editor warns about shared rows even when a filter leaves one visible
result. The writer checks Vue `v-for`, Svelte `each` bodies, common JSX
iteration patterns (including `.map()` and `<For>`) and elements inside Astro
expressions before saving. For [five exact keyed list shapes](DASHBOARD.md#one-row),
Staged mode can change one verified string in the inline array or a single-use local const array. Otherwise
change the data or shared template in source.
Custom rendering helpers and reuse across component instances cannot always
be inferred from one source file. A static class restriction concerns the
whole attribute. Existing property-specific edits still require a proven
destination and must preserve dynamic expressions.

## Static structure editing

Select a container in Layers, choose Frame or Text, then use **Insert inside**.
A frame is an empty element without generated CSS. Select it in Layers to add a
child. Text inserts `<span>New text</span>`. Delete removes a child and its
subtree. Drag a layer before or after a sibling or into another supported
container in the same file. Undo restores the original source, including whitespace.

| Format | Accepted input for structure changes                                                                    |
| ------ | ------------------------------------------------------------------------------------------------------- |
| Vue    | A static subtree in an HTML template, including SFCs with script setup, scoped CSS and dynamic siblings |
| Svelte | A static subtree in Svelte 5 markup, including components with script, style and sibling control blocks |
| Astro  | A static subtree separate from frontmatter, expressions, slots, scripts and Islands                     |
| HTML   | One static root in a fragment, or a static subtree inside explicitly closed `html` and `body` elements  |

Use explicit closing tags, quoted static attributes and a single tree.
Containers include `main`, `div`, `section`, `article`, `aside`, `nav`,
`header`, `footer`, `blockquote` and `figure`. Keep literal text in leaves
such as `p`, `button`, headings or `span`. For example:

```html
<main>
  <section><p>First</p></section>
  <aside><p>Second</p></aside>
</main>
```

The editor uses the largest supported static subtree around the selected target.
The path to that tree must follow native elements with static attributes.
Moves must stay inside the same tree. The root of a static subtree can
receive new children but cannot itself be removed or moved. A dynamic
sibling outside this tree is preserved.

In an HTML document, a table or script may sit outside the edited tree.
For example, a static `header` next to a table can accept a new child even
when the enclosing `main` cannot. The parser must match the original tag
ranges, parent path and sibling order. A browser repair that moves content
out of a table or duplicates a start tag can make the target ambiguous.
The editor rejects such targets. This check covers the parsed markup and
cannot predict later DOM changes by page scripts.

Inside the tree, unknown tags, comments, directives,
expressions, self-closing tags, mixed content and components block structural
saves. Keep the root in place. Canvas drawing, grouping and moving between
files are outside this scope. A refused edit leaves all files and history untouched.

The writer checks source positions against the format adapter, copies original
source ranges and reparses the result. Tests compare exact diffs, follow nested
children through moves, and restore the original bytes with Undo. The [dashboard suite](DASHBOARD.md#current-coverage) checks all four
formats through Layers. The hosted Chromium suite exercises insertion, reordering, deletion and three Undo steps on plain HTML. It also verifies selection, insertion and Undo on a standalone Astro page under `src/pages/`.

## Read-only quality experiment

From the repository root, pass explicit standalone files:

```sh
node scripts/check-template-quality.mjs path/to/card.css path/to/index.html
```

Each JSON line contains a file and its findings. Each finding gives a kind,
one-based line and column, and a reason. This developer script does not edit
files or send findings to MCP.

- **Duplicate declaration.** Compare property, parsed value and importance
  within one rule. Different fallback values and separate rules in media or
  scope blocks stay separate. Embedded SFC styles are unsupported. Even an
  exact repeat may restore an earlier value after an intervening declaration,
  so review the cascade before deleting anything.
- **Paragraph repair.** Flag a div that implicitly closes a paragraph when a
  stray paragraph end tag follows the div. An omitted end tag alone can be
  valid. Comments and script text are ignored. This heuristic covers one
  parser repair and cannot validate arbitrary HTML.

Run `vp test src/__tests__/template-quality.test.ts` for examples.

## React placement checks

On intrinsic JSX elements, explicit children override the children prop.
Formatting-only lines and JSX comments do not override it. An explicit null
expression does. The placement guard still checks a header supplied only
through the prop when moving its container into a footer.

For a main element, the guard treats blank literal form labels and titles as
empty. For a literal aria-labelledby list, the writer searches the source
file for matching IDs, including headings extracted into JSX variables or
sibling components. The scan also considers IDs in props passed to React's
imported `createElement` across roots in that file. Imported components, unknown props
and spreads can supply an ID. Discarded inline spreads do not contribute
labels, but calls within them can still mount a separate root. A computed ID, component, spread or dynamic child can
supply a target, so the guard refuses the move in those cases too. An enclosing
call can add siblings, including when a callback produces the JSX. The
guard checks imports and argument positions for React's memo component
callback, hydrateRoot children and root.render children. These wrappers
alone do not block a move. Named, namespace and default imports work,
including a stable variable holding the root.

The guard follows local JSX values and component functions through stable
bindings and aliases, including a component passed to React.createElement. It checks nested sibling arrays and both result branches of
conditional expressions. For `&&`, only the right operand can yield an
element. When every use selects the same entry by a fixed numeric index,
other entries are alternatives. TypeScript wrappers such as `as const`
and `satisfies` preserve this decision. An assertion like `i as 0` still
uses a variable at runtime, so it does not establish a fixed index. The guard still checks siblings around the
selected value. Factory calls, variables and spreads among the
siblings may provide labels. Plain JSX siblings go through the usual ID
scan. A static file without a matching ID permits the move. Unrelated JSX in the same file can therefore
block a valid move, and the writer cannot see labels supplied solely by an
external page shell. The guard does not compute the browser's accessible name. See
`src/__tests__/transaction-structures.test.ts`.

A style object written directly as `h(Panel, {style: {color: "red"}})` is
static data. Extracting it to `const style = {color: "red"}` and passing
`h(Panel, {style})` can cause a valid move to be refused even when the
rendered panel contains no label. A constant binding still permits property
writes, so the guard cannot rely on the initializer alone.
