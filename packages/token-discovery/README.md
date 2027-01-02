# @tenaoshi/design-system

Find repeated design values and values that match existing definitions. The library API reads source strings without loading the editor, reading the filesystem, executing project code or compiling Sass and Tailwind.

```js
import { discoverTokens } from '@tenaoshi/design-system';

const { candidates, skipped, limited } = discoverTokens([
  { file: 'theme.css', code: ':root { --brand: #f00 }' },
  { file: 'card.scss', code: '.card { &:hover { color: hsl(0 100% 50%) } }' },
  { file: 'button.tsx', code: '<button className="bg-[red] p-4" />' },
]);

console.log(candidates[0].value, candidates[0].sites.length, candidates[0].definitions[0].property);
// #ff0000 2 --brand
```

## Design system CLI

### Quick start

Run the commands from the same project root. You can use the CLI without the editor. In an existing project, replace `src` with your source directory. For an empty test directory, create this sample first.

```sh
pnpm init
mkdir src
printf '%s\n' '.card { padding: 8px; color: #2255aa }' '.badge { padding: 8px; color: #2255aa }' > src/app.css
```

Install the standalone package in your project.

```sh
pnpm add -D @tenaoshi/design-system
```

You can also install a [verified archive](#verify-the-standalone-package) with `pnpm add -D /path/to/token-discovery.tgz`. Run these commands in the consuming project with either installation method.

```sh
pnpm exec tenaoshi-design discover src
pnpm exec tenaoshi-design init src --out design-system.json
```

Review `design-system.json` before exporting. The sample produces tokens for the repeated color and spacing. If no values repeat, use `pnpm exec tenaoshi-design init src --color '#2255aa' --out design-system.json` to generate a theme from a brand color. You can also supply a project downloaded from the editor.

```sh
pnpm exec tenaoshi-design export src --project design-system.json --format css --out generated
```

Open `generated/tokens.css` to inspect the light and dark definitions. Export leaves your sources unchanged. Load the stylesheet in your app and replace literals with the chosen variables to increase coverage.

On a second run, choose a new file for `init --out` and a new directory for `export --out` (for example, `next.json` and `generated-next`). Both require an existing parent directory. Without `--out`, `init` prints JSON to stdout. Avoid redirecting stdout to an existing draft with `>`: the shell truncates the file even if generation fails.

### Inspect, audit and export

```sh
pnpm exec tenaoshi-design analyze src
pnpm exec tenaoshi-design organize src
pnpm exec tenaoshi-design components src --json
pnpm exec tenaoshi-design export src --project design-system.json --format audit --out rules
pnpm exec tenaoshi-design audit src --rules rules/token-audit.json --json
pnpm exec tenaoshi-design ci src --rules rules/token-audit.json --min-health 80
pnpm exec tenaoshi-design export src --project design-system.json --format site --out public-docs
```

`discover`, `analyze` and `organize` print candidates, analysis and scales as JSON. Exit 2 indicates an incomplete scan or invalid input. Audit and CI use the existing audit flags and exit codes. Exit 1 means a gate failed. For example, if the sample still uses literals, review the audit suggestions, apply the variables, then rerun both checks with the same rules.

`export` uses the active brand and never publishes. For a project containing a supported Badge component, try `pnpm exec tenaoshi-design export src --project design-system.json --format vue --component Badge --out vue-ui`. Repeat `--component` to select named wrappers for React, Vue or Svelte. See `pnpm exec tenaoshi-design --help` for all formats. The existing `tenaoshi-token-audit` and `tenaoshi-figma-sync` commands remain available.

### Review a source migration

Store the token mapping in `replacements.json`, for example `{"--old":"--accent"}`. For a component, create a separate `props.json` with its project-relative source path and public export name. Use `default` for the default export. Key variant mappings by the **old** prop name.

```json
{
  "file": "src/Button.tsx",
  "component": "Button",
  "props": { "tone": "intent" },
  "variants": { "tone": { "danger": "critical" } }
}
```

```sh
pnpm exec tenaoshi-design migrate src --vars replacements.json --jsx > tokens.patch
git apply --check tokens.patch
# Review the patch before applying it
git apply tokens.patch
pnpm exec tenaoshi-design migrate src --props props.json > props.patch
git apply --check props.patch
```

Review and apply each patch before generating the next one when edits may overlap. The CLI leaves source files unchanged. An empty patch means no eligible edits. Use `--json` for replacement counts and complete changed file contents. Keep patches and JSON private.

- Without `--jsx`, the variable migration is CSS-only. With it, direct static strings and interpolation-free templates inside native JSX/TSX inline styles are included. Spreads, computed or duplicate keys, dynamic values, escaped strings, custom property definitions and component props are skipped.
- Component migration handles local and resolved relative JSX/TSX imports, including aliases. Tags with spreads, conflicting names or dynamic mapped variants are skipped. Variant labels must be simple string literals. Rules cannot chain replacements. Changes affect call sites only. Check the destination contract and run your type checker after migration.
- The equivalent library calls are `migrateTokenReferences(sources, replacements, { jsx: true })` and `migrateComponentProps(sources, rule)`. Both take an array of `{ file, css }` records, with the entire source text in `css` even for TSX. If you only load JSX/TSX files, pass the other project file paths in `migrateComponentProps(sources, rule, { moduleFiles })` so competing modules such as `Button.ts` prevent a rewrite through `./Button`. Use the same project-relative paths as the sources. The CLI collects these paths automatically.

## Input and limits

Pass an iterable of `{ file, code }` objects. The extension selects the parser. The original `{ file, css }` form is also accepted. Supply each file once. An optional second argument `{ maxOccurrences: 2000 }` limits the combined number of definitions and value occurrences before grouping. The default is unlimited. Callers control input size and file selection. Check `limited` and the number of skipped sources in `skipped` before interpreting partial results.

## Reading the results

- Candidates are ordered by descending occurrence count. A literal needs two uses or one use and a matching static definition. Definitions never increase the usage count.
- Each site includes the file, one-based line and column, selector or JSX tag, property and authored value. Tailwind positions point to the class attribute or `@apply`. Selectors are shortened to 160 characters. Inactive rules count. The scanner does not measure rendered elements.
- `definitions` lists same-value CSS custom properties, static SCSS variables and Tailwind theme values. Matching across files and scopes does not guarantee visibility, semantic equivalence or safe substitution.
- Named Tailwind groups have `utility: true`. Their value is a lookup key such as `--spacing-4`, not proof that a variable exists. Known scale names need two uses unless a matching static `@theme` name is present. No default scale is assumed.

## Supported syntax

- CSS and SCSS, including nested rules, simple spacing and radius lists, font size, numeric font weight and line height. Lists count each distinct value once per declaration. Units stay distinct.
- Hex, named colors, RGB(A), HSL(A) and OKLCH. Matching preserves fractional alpha and avoids clipping wide-gamut colors into sRGB.
- Static JSX and TSX inline style objects and literal class strings. Numeric React lengths use px. Font weight and line height stay unitless.
- Common Tailwind spacing, color, typography and radius utilities in class strings and `@apply`, including simple variants and arbitrary values.

Dynamic expressions, variable chains, configuration code, Sass evaluation, negative lengths and individual values over 128 characters are outside the scan.

## Analyze a project

```js
import { analyzeTokens } from '@tenaoshi/design-system';

const report = analyzeTokens([
  {
    file: 'app.css',
    code: ':root{--brand:#2563eb} .card{color:var(--brand);padding:8px 16px;gap:24px}',
  },
]);
console.log(report.usage.percent, report.spacing.base); // 33 8
```

For migration suggestions, pass `triageTokens` the same `{ file, css }` objects as `organizeTokens`. The `css` field holds the source text, including for SCSS and JSX files.

```js
import { countReplaceable, triageTokens } from '@tenaoshi/design-system';

const { candidates } = triageTokens([
  { file: 'app.css', css: '.card { padding: 8px } .badge { padding: 8px }' },
]);
const [spacing] = candidates;
console.log(spacing.action, spacing.name, countReplaceable(spacing)); // create --space-8 2
```

`triageTokens(sources, { plan, draft, choices })` recommends one next step in `action` for each candidate. It can suggest reusing a variable (`reuse`), creating a token (`create`), aligning a nearby value (`merge`), leaving the decision to you (`decide`) or skipping the value (`ignore`). `reason` explains the recommendation, and `actions` lists the available alternatives. `countReplaceable(candidate, name)` counts the uses that the name suits and `planTokenMigration` can rewrite. It uses the suggested name by default. The rest serve another purpose or, like `padding: 12px 16px`, need manual edits. One-off values appear only when they are close to a repeated value or an existing variable. Pass reviewed candidates to `addTriagedTokens(plan, draft, additions)` to get a validated draft. Neither function changes source files. Recommendations are heuristics, so review names, purposes and visual differences first.

`analyzeTokens` takes the same input and limits as `discoverTokens`. It includes single-use values. Check `limited` and `skipped` before comparing projects.

- `usage` counts recognized literal declarations and direct CSS or SCSS variable references. A shorthand counts once, and an arbitrary utility counts as one declaration. Definitions and named utilities are excluded. The percentage is null if the denominator is zero. A reference does not prove the variable is defined.
- `usage.otherReferences` lists CSS variable references in compound values and other properties separately, counting a name once per declaration. `usage.otherDeclarations` counts the affected declarations. These figures are excluded from the direct usage percentage. Strings, comments and URL contents are ignored.
- `palette` groups literal and definition colors around frequent representatives within 0.03 Euclidean distance in OKLab and with identical alpha. A singleton has no close match. The threshold is a review heuristic.
- `spacing` records positive px values in literal spacing declarations. At least three distinct values and two-thirds coverage are required to suggest a 4px or 8px multiple. Higher coverage wins, then the larger step.
- `typography` groups font size with weight or line height from the same CSS rule or JSX style object. It does not infer inherited values.
- `duplicates` lists equal static values shared by different variable names. Separate roles or themes can intentionally share a value.

## Organize a draft

```js
import { organizeTokens, validateTokenDraft } from '@tenaoshi/design-system';

const plan = organizeTokens([{ file: 'theme.css', code: ':root{--brand:#2563eb;--night:#fff}' }]);
const draft = [
  {
    id: 'blue',
    name: '--brand',
    level: 'primitive',
    light: 'color:#2563eb',
    dark: 'color:#ffffff',
  },
  { id: 'action', name: '--action', level: 'semantic', light: 'blue' },
  { id: 'button', name: '--button-bg', level: 'component', light: 'action' },
];
validateTokenDraft(plan, draft);
```

`organizeTokens` accepts the same sources and occurrence budget as discovery. Each scale entry has a category, stable value key, existing names, a suggested CSS variable name, a literal count and an example location. A definition-only value may have zero uses. A typography key describes size, weight and line height. Review scoped definitions before reusing a name.

Use entry keys in primitives, primitive IDs in semantic tokens and semantic IDs in component tokens. Dark values inherit the reference when omitted. The optional `roles` on a scale entry ranks up to three naming suggestions by use count, with a selector and property as evidence. Select the role that fits the intended use. The heuristic uses CSS properties, selector words and references with a single recognized definition value.

A primitive’s optional `merge` array lists unused keys in its Light color group or adjacent whole-pixel spacing values. The spacing target must already occur in the plan and be a positive multiple of four pixels. For example, 7px and 9px may merge into 8px. No unit conversions are inferred. `validateTokenDraft` throws for broken references, mixed categories, name collisions and conflicting merges. The package does not store drafts or write CSS.

## Export a validated draft

```js
import { exportTokens, organizeTokens } from '@tenaoshi/design-system';

const plan = organizeTokens([{ file: 'theme.css', code: ':root { --brand: #f00 }' }]);
const draft = [{ id: 'p', name: '--brand', level: 'primitive', light: 'color:#ff0000' }];
const files = exportTokens(plan, draft, 'css');
console.log(files[0].name, files[0].content);
```

The pure function returns UTF-8-ready strings as `{ name, content }[]`. It checks references, categories and expanded names before returning. Inspect `plan.limited` and `plan.skipped` for incomplete project scans. Each format uses the chosen value for a merge. Only tokens present in the draft are emitted.

- `css` emits custom properties on `:root` and `[data-theme="light"]`, with a full `[data-theme="dark"]` scope. Rebinding aliases in each mode lets nested themes override primitives.
- `tailwind` emits mode-specific source properties and an `@theme inline` mapping. Names gain the appropriate namespace unless already present. Collisions are reported.
- `shadcn` emits `shadcn.css` for Tailwind v4. Load it after your existing theme. Exact slot names take priority over aliases such as `--color-action` for `--primary`. Missing slots keep host defaults. The stylesheet supports `.dark` and `data-theme="dark"`.
- `tailwind3` emits `tailwind.preset.json` and `tokens.css`. Add `presets: [require('./tailwind.preset.json')]` to the Tailwind v3 configuration and import the CSS. Both framework adapters require resolved values.
- `dtcg` emits separate Light and Dark JSON files grouped by level with typed values and curly-brace references. Colors use sRGB or OKLCH. Dimensions keep px and rem. Other units stay strings. Unitless line heights are numbers.
- `typescript` emits resolved scalar strings, direct reference maps and a TokenName type.
- `figma` emits custom interchange JSON with local IDs, a collection name, mode keys and variable descriptors. Map IDs and mode keys to the target document before creating variables. COLOR uses normalized RGBA, FLOAT uses numbers including px, and STRING preserves relative units and out-of-gamut colors. Missing modes are null. Incompatible alias types use resolved values and retain the original references as metadata.

Typography expands into separate scalar tokens. Existing CSS references outside the draft remain external dependencies. Sass references must be resolved before CSS or Tailwind export.

## Plan a migration

```ts
import { organizeTokens, planTokenMigration } from '@tenaoshi/design-system';

const sources = [{ file: 'app.css', css: '.card { padding: 8px }' }];
const migration = planTokenMigration(sources, organizeTokens(sources), [
  { id: 'p', name: '--inset', level: 'primitive', light: 'spacing:8px' },
]);
const { changes, patch } = migration.preview([[0, 0]], 'app.css');
```

Pass the complete source set. Each pair selects a site index and an index into that site's `options`. The destination must be an existing file in `migration.destinations`. The result contains the original and proposed source for each changed file plus a comparison patch. No files are written. Keep choices tied to the same snapshot and recheck sources before writing.

The destination is always plain CSS. Static CSS and SCSS declarations, intrinsic JSX style literals and arbitrary Tailwind spacing and radius utilities can be changed together. Static nested rules and declarations under `@media` and `@layer` retain their original conditions and source order. Review `contextual` replacements in the source diff. The visual comparison patch supports only flat, plain CSS batches.

Use `migration.targets` to inspect each candidate's level, resolved light and dark values and alias references. When multiple options match, select by intent. The editor's file checkbox selects only unambiguous sites. The `excluded` summary counts unsupported contexts, dynamic or compound values, duplicate properties and unmatched values for recognized stylesheet properties. CSS Modules exclusions count files. Existing leading `var()` references are skipped.

## Audit and CI

```ts
import { auditRules, auditTokens } from '@tenaoshi/design-system';

const rules = auditRules(plan, draft);
const report = auditTokens(sources, rules, { maxOccurrences: 2000 });
console.log(report.coverage, report.findings, report.components);
```

The numerator counts references with a registered name and category. The denominator includes supported static references and literals, including arbitrary utilities. Named utilities, definitions and dynamic expressions are excluded. A registered name can still be missing at runtime. Findings distinguish matching literals, off-scale values, unknown references and category mismatches. Component candidates group repeated intrinsic JSX elements by static style and class fields, including single-value variants with at least two shared fields. Two-axis groups require 3–8 fields and a complete grid of values. `variantIndex` and `secondIndex` identify the fields in source order. Check `componentsLimited` for truncated candidate lists.

Export `audit` to save the rules alongside your project. Export `catalog` or `html` to document the same draft. The CLI reads files and never writes them. After installing the built package, add a step to a CI job that already installs your dependencies.

```yaml
- name: Audit design tokens
  run: ./node_modules/.bin/tenaoshi-token-audit src --rules token-audit.json --min-coverage 80 --json
```

With no baseline or health threshold the default coverage threshold is 100%. Exit status is 0 at or above the exact threshold, 1 below it, and 2 for invalid input or an incomplete or empty scan. The report rounds percentages to whole numbers. The CLI skips symlinks, hidden and build directories, dependencies, and files ending in `.min.css` or `.generated.css`. The limits are 20,000 filesystem entries, 20,000 occurrences, 512 KiB per file and 16 MiB total.

## Share an offline design system report

```ts
import {
  componentCatalog,
  designSystemReport,
  organizeTokens,
  summarizeTokens,
} from '@tenaoshi/design-system';

const sources = [{ file: 'App.tsx', css: 'export function App(){return <button/>}' }];
const summary = summarizeTokens(sources, organizeTokens(sources), []);
const report = designSystemReport(summary, componentCatalog(sources), [], { language: 'en' });
```

Save `report.content` under `report.name`. Supply recorded token snapshots as the third argument to compare progress and pass `rules` in the options to include component governance. The static HTML supports English and Japanese and contains aggregate results only. Review incomplete scan indicators before sharing.

## Track dashboard metrics

Call `recordTokenSnapshot(history, summary, draft)` with a `summarizeTokens` result and the same saved draft. To track static JSX, Vue and Svelte adoption, pass the recording time and `componentAdoption(componentCatalog(sources))` as the fourth and fifth arguments. Missing measurements are distinct from zero usage. Persist the returned array in your application. The helper keeps the newest 100 records and returns the original array for unchanged metrics, incomplete scans and invalid drafts. Each snapshot stores an ISO timestamp and counts. A null covered or findings count means no audit was available.

### Dependency graph and health

`summarizeTokens(sources, plan, draft).audit` includes `graph` and `health` for a valid saved draft. Each graph row contains the expanded token name, its light and dark values and direct alias references, plus static usage locations. Health is the rounded percentage of (covered references + half the matching literals) over all audited uses. Missing evidence or an incomplete scan yields `null`.

## Detect drift

Export the saved rules as `token-audit.json`. In a project with the CLI installed, create a baseline once. Keep the working directory, scan scope and rules consistent across runs.

```sh
tenaoshi-token-audit . --snapshot > token-baseline.next.json &&
  mv token-baseline.next.json token-baseline.json
tenaoshi-token-audit . --baseline token-baseline.json --json
```

Review both JSON files before committing. The baseline stores occurrence locations, selectors, properties and values. Rerunning the snapshot command accepts the current state. Comparing never rewrites the baseline. Changing a path, selector, category, property, value or issue counts as a removal and addition. Line and column moves are ignored, and duplicate occurrences are counted.

For pull requests, add a step after checkout and dependency installation. This example uses the checked-out baseline. Review changes to the baseline and rules alongside source changes.

```yaml
- name: Check design system drift
  run: ./node_modules/.bin/tenaoshi-token-audit . --baseline token-baseline.json
```

New findings, decreased coverage or decreased health return 1, even if another metric improved. Optionally set absolute floors with `--min-coverage 80 --min-health 90`. With either a baseline or a health floor, the implicit coverage floor is 0. Gates use unrounded percentages. Invalid inputs, incomplete scans and empty audits return 2.

```ts
import { tokenBaseline, compareTokenBaselines, tokenHealth } from '@tenaoshi/design-system';

const current = tokenBaseline(report);
const { added, resolved, unchanged, regressed } = compareTokenBaselines(previous, current);
console.log(tokenHealth(current), added, resolved, unchanged, regressed);
```

## Plan and review component changes

```ts
import {
  componentCatalog,
  componentDependencyGraph,
  organizeTokens,
  planConsolidation,
  planDesignMigration,
  summarizeTokens,
} from '@tenaoshi/design-system';

const file = 'Page.tsx';
const sources = [
  {
    file,
    css: 'function First(){return <i/>} function Second(){return <i/>} export function Page(){return <><First/><Second/></>}',
  },
];
const catalog = componentCatalog(sources);
const graph = componentDependencyGraph(catalog, { file, name: 'First' });
const summary = summarizeTokens(sources, organizeTokens(sources), []);
const plan = planDesignMigration(catalog, summary);
const preview = planConsolidation(sources, {
  file,
  left: 'First',
  right: 'Second',
  name: 'Shared',
});
```

The graph follows statically resolved references, reports cycles involving the selection and gives the shortest distance to each consumer. Dynamic references may be absent. Pass component rules as the third argument to `planDesignMigration` to prioritize deprecated references before token coverage and consolidation. Up to 100 tasks are returned. Check `limited` for truncated or incomplete results.

Use the left and right names from a consolidation candidate. Only local function declarations or single-const arrows with matching declarations apart from the name, used solely as JSX tags in the same module, qualify. Review the proposed text and React state behavior before applying. The function performs no writes. The editor checks the source snapshot and requested name again on apply.

## Merge exports, extract variants and track progress

Use the left and right sides returned by `standardizeComponents`. Both planners return in-memory changes for review. Check state, effects and styling before applying.

- `planCrossFileConsolidation(sources, {file, left, rightFile, right})` keeps the first implementation and forwards the second export to it. Use standalone JSX/TSX exports with matching declarations apart from their names. Modules with imports, directives or additional statements are unsupported. Unambiguous extensionless single-binding relative imports can be updated directly. Other consumers keep using the forwarding export. The editor also checks for unscanned JS/TS siblings.
- `planVariantConsolidation(sources, {file, left, right, name})` accepts local pairs with matching JSX and different static class names or inline style literals. By default, the original names become values of a required `variant` prop. Pass `suggestVariantAxis(pair)` or an edited third argument such as `{prop: 'intent', values: ['info', 'danger']}` to change the public API. Values correspond to the left and right definitions in that order. Dynamic differences, conflicting props and spread call sites require manual review.
- `suggestVariantGrids(catalog)` finds groups of four local components with independent tone and size differences. For each candidate, review the name and value mappings, then call `planMultiAxisConsolidation(sources, {...grid, name: 'SharedPill'})`. Members correspond to coordinates 00, 01, 10 and 11. Both axes must affect a static literal and each changing literal must depend on just one axis. Unresolved bindings and conflicting props prevent automatic consolidation.
- `compareMigrationPlans(parseMigrationPlan(previous), parseMigrationPlan(current))` compares parsed JSON objects from the same project. It carries forward review marks for unchanged tasks. A missing task remains unverified when scans are incomplete or rules differ. Legacy v1 plans without rules can be imported. The editor accepts files up to 4 MiB. Download the updated plan to retain progress.

## Sync and migration

```js
import { syncTokenProjects, designSystemChangelog, migrationGuide } from '@tenaoshi/design-system';

const review = syncTokenProjects(plan, draft, baseJson, incomingJson);
if (review.conflicts.length) console.log(review.conflicts.map((item) => item.name));
const changelog = designSystemChangelog(versions);
const guide = migrationGuide(versions.at(-1), versions.at(-2));
```

Supply a draft with tokens, policy and optional brands, plus two exported project strings. Pass a fifth argument such as `{ '--accent': 'incoming', '--space': 'draft' }` after reviewing conflicts. Check `error` and only use `merged` when present. Resolution selects whole tokens by public name. References are mapped back to local IDs. Renames appear as removal and addition. All three inputs need the same active brand and policy. Inactive brands stay local. Nothing is written automatically.

Supply snapshots in ascending order. The changelog shows the latest first and compares the earliest included snapshot against an empty project. For the guide, pass a newer and an older snapshot. Review breaking changes and any declared replacements before updating consumers.

## Upgrade checks and temporary CSS aliases

`diffProjects(before, after)` checks both modes of the active CSS export when brands change, including the individual typography properties. CI and migration guides use the same results.

```ts
import { planCompatibilityCss, qualityBreakdown } from '@tenaoshi/design-system';

const migration = planCompatibilityCss(plan, previous.project, current.project);
console.log(migration.choices);
const file = migration.generate({ '--old-accent': '--accent' });
const priorities = qualityBreakdown(summary.audit)?.improvements;
```

Choose replacements explicitly from the returned targets. The generator accepts removed variables only and checks category and mode availability. It skips names referenced by the new export. Check other stylesheets for conflicting declarations. Load the generated CSS after the new active brand's tokens and remove it once consumers migrate. No source files are modified.

Quality groups are ranked by the estimated health points recovered when all occurrences in a file and issue group become valid token references. Matching literals already earn half credit. Incomplete or empty scans yield `null`.

## Component impact

Build an index from the same source snapshot used to summarize the saved draft. Include JSX and TSX files in the array of `{ file, css }` records.

```js
import {
  buildImpactIndex,
  summarizeTokens,
  traceTokenImpact,
  designSystemDependencies,
} from '@tenaoshi/design-system';

const summary = summarizeTokens(sources, plan, tokens);
const index = buildImpactIndex(sources, summary);
const sites = (summary.audit?.graph ?? [])
  .filter((row) => row.name === '--accent')
  .flatMap((row) => row.sites.map((site) => ({ ...site, name: row.name })));
const result = traceTokenImpact(index, sites);
const graph = designSystemDependencies(index, summary.audit?.graph ?? [], '--accent', 'light');
```

Supply additional named sites for aliases when following a theme's dependencies. Each affected component has one shortest path from a directly affected JSX owner. Inspect `files`, `unattributed` and `limited` before assessing coverage. Stylesheet selectors do not identify JSX owners and source paths do not imply runtime routes.

## Vue and Svelte packages

```ts
import { prepareFrameworkPackage, generateFrameworkPackage } from '@tenaoshi/design-system';

const { review } = prepareFrameworkPackage('vue', plan, tokens, sources, { components: [] });
const files = generateFrameworkPackage('vue', plan, tokens, sources, {
  name: '@example/ui-vue',
  version: '1.0.0',
  components: ['Badge'],
});
```

Use `'svelte'` for Svelte 5.16+ source components. Vue 3.3+ uses ESM render functions. Preserve the nested `components/` directory when writing the returned files, then run `npm pack`. Both packages are private by default. Import named components from the package, CSS from `/tokens.css` and token maps from `/tokens`. The Svelte package needs a bundler that compiles Svelte dependencies.

The input is the same static JSX/TSX subset as the React export. Review the eligible list, omitted components and external variables first. No application logic, imported class styles or arbitrary template markup is copied. The wrappers support static variants, native attributes and default content. Inspect class and style merging in the target framework when consumers override styles.

## Share a registry between projects

```ts
import { compareRegistry, exportRegistry, restoreRegistry } from '@tenaoshi/design-system';

const file = exportRegistry(plan, [{ name: 'Ocean', project: latest.project }]);
const systems = restoreRegistry(destinationPlan, file.content);
const updates = compareRegistry(localSystems, systems).filter((row) => row.status === 'update');
```

The versioned file contains 1–20 named projects, including every brand and policy. Check exception paths and reasons before sharing. Import validates all entries against the destination plan and rejects duplicate names after Unicode normalization and case folding. The 2 MiB limit applies to the whole file. Pass validated entries to `compareRegistry(localSystems, systems)` to classify incoming rows as new, unchanged or updated. Each update includes the previous registration and semantic project changes. Local-only registrations are never marked for deletion. Storage, distribution and the choice of systems to apply remain with the caller.

## Prepare a design system release

`suggestRelease(draft, latest)` compares a saved token project with the latest version. It suggests 1.0.0 initially, a major bump for breaking changes, minor for token or brand additions and patch for other changes. Unchanged drafts have no suggested version. Pass an optional third argument `{ baseline, current }` to include component API breaks. Capture both with `componentSnapshot(componentCatalog(sources))` from the same relative paths at each revision. A removed variant alone can trigger a major bump. Review `compatibility.uncheckedProps` for incomplete contracts. Pass the current API as the optional fifth argument to `createVersion(plan, draft, version, previous, api)` to retain an independent copy. Use `latest.componentApi` as the next baseline when present. Older token-only records remain valid.

`releaseBundle(versions, baselineVersion)` takes retained versions in ascending order through the selected release. It returns the project JSON, Markdown notes, changelog and a migration guide if a previous version exists. The default comparison uses the preceding version. A recorded API adds `component-api.json`. Two recorded APIs also add `component-changes.json` with breaking changes and unchecked counts. Both can contain relative source paths. The project contains every brand and policy, including exception reasons and paths. Keep the bundle separate from the public site.

## Public documentation

```ts
import { componentCatalog, publicDesignSystemSite } from '@tenaoshi/design-system';

const site = publicDesignSystemSite(plan, tokens, componentCatalog(sources), { brand: 'Ocean' });
```

For declared string variants with matching static styles, the site shows interactive light and dark samples. Only supported CSS scalars and resolved public tokens are rendered on a sample label. The page does not import component markup, classes, handlers or application code.

Host the returned `index.html` and `tokens.css` side by side. The static page includes search, theme comparisons, CSS instructions, public binding names and known prop declarations. Incomplete scans are rejected. Review token values and public labels before sharing. The internal `designSystemSite` includes source locations and usage information and should stay private.

## React component package

```js
import { generateReactPackage } from '@tenaoshi/design-system';

const files = generateReactPackage(plan, tokens, sources, {
  name: '@example/ui',
  version: '1.0.0',
});
```

For a preflight, import `prepareReactPackage` and call it with the same arguments and `components: []` in the options. Check `review.eligible` for classes and external CSS variables and `review.omitted` for reasons and component dependencies. Pass `components: ['Badge']` to generate only that export. Omit the option for all eligible exports. An empty selection returns no files in preflight and fails in `generateReactPackage`. Unknown and duplicate selections fail. The review is separate from the archive.

Write the files into an empty directory and run `npm pack`. Install the archive alongside React 18+ in the consuming application. Import named components from `@example/ui`, light and dark maps from `@example/ui/tokens` and styles from `@example/ui/tokens.css`. The package defaults to private.

Only exported JSX wrappers with a supported HTML root, one forwarded props spread and static styles or local variant maps qualify. For example, `export function Badge(props) { return <span className="badge" {...props} /> }` produces a named Badge export. Class styles must be provided by the application. The generator reconstructs native element props and variant types. It omits custom behavior, conflicting names and unsupported wrappers. Check the generated README for included components and the omitted count. Incomplete scans and empty selections fail.

## Installable token package

```js
import { generateTokenPackage } from '@tenaoshi/design-system';

const files = generateTokenPackage(plan, draft, {
  name: '@example/ocean-tokens',
  version: '1.0.0',
});
```

Write each returned file to a new directory using its `name` and UTF-8 `content`. Run `npm pack` there, then install the archive in the consuming app with `npm install ./example-ocean-tokens-1.0.0.tgz`. No compile step is required. The package contains only the selected draft, its CSS, declarations and package metadata. React component sources and other brands stay in the project. Resolve external CSS and Sass references before packaging. Use a lowercase package name and a stable three-part version. Generated packages have `private: true`.

```ts
import {
  light,
  dark,
  lightReferences,
  darkReferences,
  type TokenName,
} from '@example/ocean-tokens';
import '@example/ocean-tokens/tokens.css';
```

The maps use CSS variable names, including the leading `--`. The reference maps identify aliases. Set `data-theme="dark"` on a container to switch CSS values.

## Review components and generate a library

```ts
import {
  buildTheme,
  componentCatalog,
  generateDesignLibrary,
  organizeTokens,
  standardizeComponents,
} from '@tenaoshi/design-system';

const sources = [{ file: 'Card.tsx', code: 'export function Card(){return <div/>}' }];
const catalog = componentCatalog(sources);
const plan = organizeTokens(sources);
const tokens = buildTheme(plan, [], '#365acf');
const review = standardizeComponents(catalog);
const files = generateDesignLibrary(plan, tokens, catalog);
```

Review up to 50 pairs with identical bodies or similar static styles. Check the listed prop and variant differences and imported bindings before consolidating. No source files change.

The library includes private package metadata, CSS, typed tokens, an entry point, a component inventory and setup instructions. Review the inventory for omitted or ambiguous exports and incomplete scans. Place approved JSX/TSX modules under `components/` with their relative paths intact and bring their dependencies. The generator never copies component bodies.

## Enforce component rules

Save the following as `component-rules.json` or download rules from the component catalog.

```json
{
  "version": 1,
  "pascalCase": true,
  "camelCaseProps": true,
  "deprecated": { "OldButton": "Button" },
  "forbiddenProps": { "Button": ["legacyColor"] }
}
```

Run `tenaoshi-token-audit src --component-rules component-rules.json` alone or with project and adoption checks. Exit codes are 0 for no detected violations, 1 for a failed check and 2 for invalid input or an incomplete catalog scan. Use `auditComponentRules(catalog, rules)` in code. Results count all findings and include the first 200 locations.

Rules match catalog definition names across all files. Deprecations flag resolved references including aliased imports. Prop rules check detected declarations, allowing data and ARIA attributes. Inspect `partialApis` for components whose complete prop contract could not be verified. A clean report covers only detected components and props.

## Generate a React starter

```ts
import { scaffoldDesignSystem } from '@tenaoshi/design-system';

const files = scaffoldDesignSystem('#365acf');
```

The six returned `TokenFile` objects contain a restorable project, light and dark CSS variables, a React button and stylesheet, an example and a README. Save them together in a new directory in a React + TypeScript app with CSS imports. The function accepts a six-digit hex color and performs no file writes.

## Check component APIs

```ts
import { componentCatalog, componentApiReport } from '@tenaoshi/design-system';

const catalog = componentCatalog([
  {
    file: 'Label.tsx',
    code: 'export function Label(p: { text: string }) { return <span>{p.text}</span> } const example = <Label />',
  },
]);
console.log(componentApiReport(catalog));
console.log(catalog.components[0].api?.diagnostics);
```

The example reports a missing `text` prop. Check `api.props` for explicit use counts and string choices. Only local, closed object types support missing and unknown prop checks. Spreads, dynamic variants and imported contracts can make the analysis partial. Each component retains up to 50 diagnostics.

## Document components

```sh
tenaoshi-token-audit src --components > components.md
tenaoshi-token-audit src --components --json
```

No token rules are required. `componentCatalog(sources)` and `componentMarkdown(catalog)` provide the same inventory and document generation in memory. The scanner looks for top-level named functions and function-valued variables that return JSX directly. It reports parameter source, first-value examples for static variant maps, and local or unambiguous relative JSX references. Examples may need additional required props. Equal function body text identifies possible duplicates, even if surrounding bindings differ.

The catalog is bounded to 500 components, 32 preview fields per component and 5,000 references, with up to ten duplicate matches per definition. A partial scan returns status 2. Dynamic rendering, barrel re-exports, path aliases and external consumers can hide uses. An empty reference list is not proof that deletion is safe. Review generated documents before sharing since signatures can include defaults.

## Build the standalone package

Run `npm pack` in this directory after installing workspace dependencies. The prepack step builds ESM and TypeScript declarations. Install the resulting tarball in a separate project with `npm install /path/to/tenaoshi-design-system-0.1.0.tgz`. The editor and server are not required.

## Vue, Svelte and Astro

The scanner accepts `.vue`, `.svelte` and `.astro` files. It reads literal template classes, inline CSS, and embedded CSS or SCSS. Inline locations identify the opening tag. The catalog uses file names for component names, follows direct relative default imports and recognizes common `defineProps`, `export let`, `$props()` and `interface Props` declarations. This static parser does not compile templates, evaluate bindings or follow implicit registrations. Review ambiguous markup and dynamic expressions in source. Source rewriting and repeated JSX extraction do not modify these files.

## Adoption report

```sh
tenaoshi-token-audit . --report > adoption.html
tenaoshi-token-audit . --baseline token-baseline.json --report > adoption-with-drift.html
```

The self-contained HTML includes coverage, health, findings by file and source locations. Baseline comparisons and explicit thresholds still control the exit status. Without a baseline or thresholds, report generation has no coverage floor. `adoptionReport(current, drift, history)` also accepts dashboard history. The CLI does not read editor history. Review the report before sharing project paths and values.

## Import Figma variables and review changes

Pass the saved REST local variables response (`meta.variableCollections` and `meta.variables`) to `importTokens`. This differs from the outbound `figma-variables.json` interchange file. Local COLOR and FLOAT variables and compatible aliases are supported across collections. Light and Dark mode names are case-insensitive. A single mode supplies the base value. Extra modes, remote variables, opacity and unsupported types are skipped with warnings. Most numeric values use px. Font weights and line heights use unitless values. Names are lowercased and spaces and slashes become hyphens. Review collisions across collections.

```ts
import {
  organizeTokens,
  importTokens,
  refactorTokens,
  diffProjects,
} from '@tenaoshi/design-system';

const plan = organizeTokens([]);
const { tokens, warnings } = importTokens(plan, [], 'figma', responseText);
console.log(warnings);
const source = tokens.find((row) => row.name === '--brand-ocean');
if (source) {
  const next = refactorTokens(plan, tokens, null, {
    action: 'rename',
    source: source.id,
    name: '--accent',
  });
  console.log(next.impact, diffProjects({ tokens, policy: null }, next));
}
```

For `redirect` or `merge`, supply a `target` token ID instead of `name`. Merge removes the source. Pass the active policy as the third argument and optional brands as the fifth. Validate the result before updating application code. To compare saved projects, pass two `restoreProject` results to `diffProjects`. It ignores regenerated IDs and row ordering and lists breaking changes first.

## CSS writeback and versions

```ts
import { planTokenWriteback, createVersion, releaseNotes } from '@tenaoshi/design-system';

const review = planTokenWriteback(
  [{ file: 'theme.css', css: ':root{--old:red}button{color:var(--old)}' }],
  { action: 'rename', source: '--old', target: '--new' },
);
console.log(review.changes);
const snapshot = createVersion(plan, { tokens, policy: null }, '1.0.0');
const notes = releaseNotes(snapshot);
```

The planner returns edits in memory. Pass all scanned sources and optional scan status as the third argument. Verify file digests again before writing. Rename updates definitions and uses, redirect updates references, and merge also removes the source definition. Use plain CSS with a single global `:root` definition and optional dark override. Unsupported scopes, detected non-CSS uses, incomplete scans, collisions and reference cycles block the operation. Check dynamic uses and unscanned files separately.

Pass a previous snapshot to `createVersion` as the fourth argument to enforce ascending stable versions. Pass it as the second argument to `releaseNotes` to generate a Markdown comparison. Keep snapshots private if governance rules contain sensitive paths or explanations.

## Review and sync Figma Variables

`reconcileFigma(plan, tokens, remote, base?, choices?)` compares parsed local variables from the Tenaoshi collection against the draft and an optional last synced Tenaoshi export. Inspect `changes`, then resolve conflicts with choices such as `{ '--accent:light': 'figma', '--accent:dark': 'draft' }`. Unresolved decisions withhold both `tokens` and `file`. Only existing compatible names can be pulled. On a FLOAT pull, line heights keep the local unit (px or a unitless multiplier) for each mode. Import remote-only variables separately. The returned file is the merged input to the CLI. Retain it as the next baseline only after verifying the sync.

Export `figma-variables.json` from Tenaoshi. Compare offline with a saved response from Figma’s [GET local variables endpoint](https://developers.figma.com/docs/rest-api/variables-endpoints/). The editor offers the same comparison without sending anything to Figma.

```sh
tenaoshi-figma-sync --local local-variables.json
```

For a live comparison, supply a personal access token through `FIGMA_TOKEN` in the environment. The Variables REST API requires an eligible Enterprise seat, file access and `file_variables:read`. Applying changes also requires `file_variables:write`. Keep credentials out of source control and review files.

```sh
tenaoshi-figma-sync --file FILE_KEY > review.json
```

Review the file key, original values, proposed changes and API payload. Only run the following command when ready to write to that file.

```sh
tenaoshi-figma-sync --file FILE_KEY --apply review.json
```

Sync is one-way into the local Tenaoshi collection. A missing collection is created with Light and Dark modes. An existing collection must have unique modes with those names. Variables match by level and name. Unmatched remote variables are preserved. Ambiguous collections, missing mode values and type conflicts stop the operation. Renaming a token creates a new variable. The CLI rereads local variables, requires the regenerated plan to match the review, sends a single batch and reads back the result. Concurrent changes between the read and write are possible. If verification fails, compare again before retrying. `figmaSyncPlan(exported, localResponse)` is the offline API.

## Drafts, themes and accessibility

```js
import {
  organizeTokens,
  suggestTokenDraft,
  buildTheme,
  exportTokens,
  auditAccessibility,
} from '@tenaoshi/design-system';

const sources = [{ file: 'app.css', code: '.a{gap:8px;color:#888;background:white}.b{gap:8px}' }];
const plan = organizeTokens(sources);
const draft = suggestTokenDraft(plan, [], 2);
const themed = buildTheme(plan, draft, '#365acf');
console.log(exportTokens(plan, themed, 'css')[0].content);
console.log(auditAccessibility(sources));
```

Suggestions preserve the input draft, skip merged values, rank primitives by use count and omit tied roles. The draft limit is 200. Theme generation requires eight free slots and available names. The scan reserves CSS variable names even for unresolved values. A primitive can reuse an existing variable only when its definitions resolve to a single matching value. A primitive can reference an explicit override such as `custom:spacing:10px`, `custom:color:#224466` or `custom:typography:16px / 400 / 1.5`. Ordinary scan keys still have to exist in the current plan.

Run `tenaoshi-token-audit src --accessibility` without a rules file for JSON results. Exit codes are 0 for no detected contrast failures, 1 for contrast findings and 2 for incomplete scans or errors. The static check pairs opaque byte-representable colors in one declaration block and resolves CSS variable chains when each name has an unconditional `:root` definition (including inside cascade layers) and no conflicting values. The contrast threshold is 4.5, or 3 for text at least 24px or bold text at least 18.67px. Text below 12px is advisory. Check unresolved colors, dynamic expressions, inheritance, the cascade and actual rendered states separately.

## Offline documentation

```js
import { componentAdoption, componentCatalog, designSystemSite } from '@tenaoshi/design-system';

const catalog = componentCatalog(sources);
console.log(componentAdoption(catalog));
const site = designSystemSite(plan, themed, catalog, { brand: 'Ocean' });
console.log(site.name, site.content.length);
```

Write the returned HTML to `design-system.html`. Search, category filters, light and dark previews, variant controls and token links work locally. The optional brand labels the supplied draft. Each documented API lists inferred prop types and choices, presence, usage counts and source diagnostics. Follow component links to inspect dependencies. Partial contracts mark uncertain prop presence as unconfirmed. Review the project-relative paths, examples, variants and usage locations before sharing the file.

### Component adoption

For styled JSX roots, `doc.adoption` lists matching native element locations and a static use count. The aggregate `componentAdoption(catalog)` counts comparable uses across components and divides by uses plus candidates. Tests, stories, ambiguous matches and dynamic candidate styles are excluded. The scan caps native sites at 5,000, candidate locations at 100 per component and field comparisons at 500,000. The percentage is null for incomplete scans or an empty denominator. Check behavior and accessibility before replacing any candidate.

### Review a JSX migration

```ts
import { componentCatalog, planComponentMigration } from '@tenaoshi/design-system';

const catalog = componentCatalog(sources);
const button = catalog.components.find((c) => c.name === 'Button');
if (button?.adoption?.candidates.length) {
  const plan = planComponentMigration(sources, {
    file: button.file,
    name: button.name,
    sites: button.adoption.candidates.slice(0, 1),
  });
  console.log(plan.changes);
}
```

Supply the complete source array, including possible import targets, and pass partial scan status as the optional third argument. The planner only returns source edits. Check file contents again before writing them. Use up to 100 selected sites with static styles and one unambiguous variant per axis. The target must forward props and children. New relative imports require an isolated component module. Review custom module resolution, TypeScript, events and accessibility in the consumer app.

## Migrate CSS variable references

In **Organize → Versions → Compatibility CSS**, choose replacements and download the CLI mapping. Alternatively, create a JSON object such as `{"--old-accent":"--accent"}`. Verify that the new variables are defined in the target themes. Run from the repository root.

```sh
tenaoshi-token-audit src --migrate-vars replacements.json > migration.patch
git apply --check migration.patch
git apply migration.patch
```

Review the patch before the last command. The CLI itself does not write files. An empty patch means no matching edits. Use `--json` instead for full changed file contents and counts, or call `migrateTokenReferences([{file,css}], replacements)` in memory. Keep both outputs local if source code is private.

Only CSS declaration values, including CSS Modules and nested fallbacks, are rewritten. Definitions, alias declarations, selectors, strings, URLs, comments, escaped values and non-CSS files are left alone. Chained or cyclic mappings are rejected. The command does not resolve the CSS cascade or check external stylesheets.

### Component upgrade plans

Call `planComponentUpgrades(baseline, componentCatalog(sources))` with an earlier public API snapshot and the current catalog. It ranks breaking changes by the number of diagnostic locations. Each task includes the reason, current prop contract when available, recommended step and whether manual review is needed. The separate `callers` list contains possible consumers. A removed export may have no resolved callers. Review imports before editing. Plans contain relative file paths and never modify source.

## Design system CI

Use `--ci` to check multiple metrics against one set of source files. This example assumes the CLI is installed and both baselines are committed. Pick thresholds appropriate to your project.

```yaml
- name: Check design system
  shell: bash
  run: |
    ./node_modules/.bin/tenaoshi-token-audit src --ci \
      --rules token-audit.json --baseline token-baseline.json \
      --min-coverage 80 --min-health 85 --accessibility \
      --component-rules component-rules.json --adoption-baseline adoption.json \
      --min-adoption 75 | tee -a "$GITHUB_STEP_SUMMARY"
```

The Markdown table reports all requested checks, including failures. Use `--ci --json` for a machine-readable `{ passed, checks }` summary. Both outputs omit names, paths and source text. Use the individual commands below for locations and details. Exit code 1 means a check failed. Invalid input or an incomplete scan exits with 2. The Bash step uses pipefail so that tee preserves the failed step.

### Compare a pull request with the base revision

Run the first command on the base revision and retain its JSON as a build artifact. On the proposed revision, supply that artifact with the same rules and check options. A base check that exits 1 still produces a usable report. Exit 2 means the report cannot be used.

```sh
tenaoshi-design ci src --min-health 80 --min-adoption 75 --json > base-ci.json
tenaoshi-design ci src --min-health 80 --min-adoption 75 --compare-ci base-ci.json
```

The Markdown table lists both values, numeric changes and verdict transitions. Percentages use percentage points. Missing checks and changes in adoption scope have no numeric delta. The exit code still follows the current checks. Add `--json` for the current summary plus `comparison`. In memory use `compareCiSummaries(base, head)` or `ciComparisonMarkdown(base, head)` on two parsed CI summaries. Only fixed labels and aggregate metrics appear in the comparison.

With no check options, `--ci` runs the default token audit. When combining checks, include `--rules`, `--baseline`, `--min-coverage` or `--min-health` to enable token checks. Add `--project` and `--previous-project` together to detect breaking changes. Contrast failures block the build with `--accessibility`. Unresolved pairs and partial component APIs are reported separately. Create snapshots in a separate command.

Add `--ci --min-file-health 70` to require at least 70 health points in every file with measured token uses. Each matching literal earns half credit. The threshold uses the unrounded score and sets the implicit coverage floor to zero. Combine it with `--min-health` for the overall floor. In memory, `fileHealth(auditTokens(sources, rules), 70).scores` lists files from lowest score to highest.

### Public component contracts

```sh
tenaoshi-token-audit src --component-snapshot > components-api.json
# Compare a later revision from the same working directory
tenaoshi-token-audit src --component-baseline components-api.json
tenaoshi-token-audit src --ci --component-baseline components-api.json --min-file-health 70
```

The snapshot records the catalog's public binding per JSX/TSX component and Vue or Svelte component (default export), identified by file and export name. Moving a file counts as removing the old binding. Closed local TypeScript declarations support checks for removed and newly required props, known primitive type changes and narrowed string choices. Unknown prop contracts are checked only for the export and counted in `uncheckedProps` for matched components. Dynamic JSX uses do not invalidate known declarations. A JSX return in a conditional expression can establish a component contract without establishing a single editable root. Usage tracking recognizes direct relative `next/dynamic` arrow loaders and static `.then(module => module.Name)` projections. Such dynamic references are excluded from automatic prop edits. This is not a full TypeScript assignability check. Use the individual comparison for detailed findings. Only totals appear under `--ci`.

For Vue script setup, use typed defineProps, withDefaults or static runtime prop declarations. Svelte supports typed $props() and export let in instance scripts. Static template attributes contribute usage counts and variant diagnostics. Imported type definitions, Vue Options API and dynamic expressions are outside the supported subset. Template source is never executed or rewritten.

Use `componentSnapshot(componentCatalog(sources))` to capture the baseline, then `componentCompatibility(previous, current)` for changes and unchecked counts or `checkDesignSystem({ compatibility: { catalog, baseline } })` to combine gates.

Static Vue and Svelte adoption compares single native roots with matching tag, class and inline style in the same framework. Ambiguous matches, dynamic styling, tests and stories are excluded. Template candidates are read-only. Baselines that include measured template sites use version 2. JSX-only samples keep version 1. Capture a new baseline when switching scopes.

Capture a baseline from a known good revision. Keep the previous project export and adoption snapshot outside the source scan and use the same source directory for subsequent runs.

```sh
tenaoshi-token-audit src --adoption-snapshot > adoption.json
tenaoshi-token-audit src --project design-system.json --previous-project previous.json
tenaoshi-token-audit src --min-adoption 75 --adoption-baseline adoption.json
```

The project pair and adoption flags can be combined in one JSON report. Choose your own minimum. Regression checks use counts before rounding. Exit 0 passes, 1 indicates breaking changes or a failed adoption gate, and 2 indicates invalid input or an incomplete scan, including an adoption check without comparable sites. Run existing CSS drift checks with `--baseline` separately. Use `checkDesignSystem({ projects: { plan, current, previous }, adoption: { catalog, minimum, baseline } })` in memory with project JSON strings and a parsed adoption baseline.

## Verify the standalone package

From the repository root run `vp run test:token-package`. To retain the verified archive, run `node scripts/check-token-package.mjs /tmp/token-discovery.tgz` with an unused output path. Run **Release design system package** with the version field empty for verification only. It retains the tarball and SHA-512 checksum for seven days. Both paths build from source, install into a temporary project and verify TypeScript, ESM and all three CLIs. They also run `npm publish --dry-run --offline --ignore-scripts` on the same archive and check its package ID and integrity against the original pack result. Neither verification mode publishes to npm.

For a workflow artifact, extract the ZIP and run `shasum -a 512 -c token-discovery.tgz.sha512` in the extracted directory. Compare the checksum with the summary of the reviewed workflow run before installing the tarball. The offline check cannot verify npm scope permissions or version availability. Check both separately before releasing this package independently of the editor.

## Optional governance policy

Add a `policy` object to the exported audit rules. For example, if both color tokens are registered, the following policy permits the old name only on the specified property in one file through the given UTC day.

```json
{
  "naming": "kebab-case",
  "deprecated": { "--old-action": "--color-action" },
  "exceptions": [
    {
      "token": "--old-action",
      "file": "src/legacy.css",
      "property": "background-color",
      "reason": "Legacy toolbar awaiting migration",
      "expires": "2027-03-31"
    }
  ]
}
```

Use `"any"` to disable naming checks. Replacements must be registered in the same category and must not be deprecated. The CLI uses exact paths relative to its working directory. Only supported direct references count, including literal fallbacks. Exceptions never waive naming, category or coverage checks. An expired exception is a violation even when unused.

Run `tenaoshi-token-audit src --rules token-audit.json --json` and inspect `governance.violations` and `governance.waived`. A policy violation exits with 1 independently of coverage, health and drift. Malformed policies exit with 2. Existing rules without a policy keep their previous behavior.

## Import and project files

```js
import {
  organizeTokens,
  importTokens,
  exportProject,
  restoreProject,
} from '@tenaoshi/design-system';

const plan = organizeTokens([]);
const { tokens, warnings } = importTokens(
  plan,
  [],
  'css',
  ':root{--brand:#365acf;--action:var(--brand)}.dark{--brand:#8899ff}',
);
const file = exportProject(plan, tokens);
const restored = restoreProject(plan, file.content);
console.log(file.name, restored.tokens.length, warnings);
```

`importTokens(plan, current, format, content, darkContent?)` returns a complete additive draft and warnings. The supported formats are `css` (root and theme variables), `dtcg` (optional second JSON for dark values), and `tailwind` (static theme JSON or CSS with `@theme`). Unknown dimensions default to spacing. Only supported scalars and direct aliases up to three levels are imported. Input is limited to 512 KiB per file and 2,000 candidates. The combined draft holds up to 200 tokens. Review warnings before using it.

`exportProject(plan, tokens, policy?)` stores a versioned JSON document with both modes, references, merge choices and an optional governance policy. `restoreProject` validates the file before returning the replacement draft. Missing scanned literals become explicit values on another project. Missing merge groups or unresolved external references require a compatible plan. Files contain no project source code or history. Check policy paths and exception reasons before sharing.

Pass a fourth argument to store multiple brands in a v2 project. The top-level tokens and policy belong to the active brand. Single-brand calls without this argument still produce v1. Both versions can be restored.

```ts
import { buildTheme } from '@tenaoshi/design-system';

const project = exportProject(plan, tokens, null, {
  active: 'Default',
  others: [{ name: 'Ocean', tokens: buildTheme(plan, [], '#006688'), policy: null }],
});
const multi = restoreProject(plan, project.content);
if (multi.version === 2) console.log(multi.brands.active);
```

To compare two brands without changing the active draft, call `compareBrands(multi, 'Default', 'Ocean')` from the package. The result includes counts for identical, changed and missing names, per-token field differences and any governance changes. Both brands must exist and be distinct.

Use `storybookFile(doc)` on a component from `componentCatalog(sources).components`. It returns a CSF story file with variant controls or `undefined` for unsupported exports. Save it beside the original JSX or TSX module and supply any additional required props.
