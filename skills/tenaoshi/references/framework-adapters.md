# Framework support and source writes

Tenaoshi reads dev-time source stamps to identify authored elements. A source stamp can be missing on elements rendered entirely at runtime. The editor refuses writes it cannot target safely.

| Markup             | Source edits                                                                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| React JSX/TSX      | Supported class expressions, literal text and props, and eligible structural edits such as insert, reorder and reparent.                                            |
| Vue, Svelte, Astro | Supported static class and literal text edits, including Tailwind-backed layout edits. Dynamic bindings, spread attributes, and structural edits have restrictions. |
| Plain HTML         | Supported static class and literal text edits, including Tailwind-backed layout edits. The dev plugin stamps body content in projects without a detected framework. |

For Vue, Svelte, Astro and HTML, use Layers to insert an unstyled frame or text, delete children, reorder siblings or move a child within one file. Structure changes require a single explicitly closed static tree, with a plain template wrapper for Vue. Keep the root. Scripts, stylesheets embedded in the file, directives, components, expressions and control flow are outside this subset.

CSS routing is separate from template parsing. Use the inspector's destination picker to see which authored rules and writable stylesheets are available. StyleX writes and new CSS Module keys require a supported JSX binding. The editor can migrate supported static inline declarations. Adding or setting a style attribute through the mutation service is refused with `INLINE_STYLE_DISABLED`.

React JSX is parsed with Babel and written through the JSX writer. Vue uses `@vue/compiler-sfc`, Svelte uses `svelte/compiler`, and Astro and HTML use a position-based tag scanner. Always check the source after a canvas save, especially for a component shared by multiple instances.

If a class is conditional, text is computed, or the operation crosses component or lexical boundaries, inspect the source and explain the refusal before suggesting a manual edit.
