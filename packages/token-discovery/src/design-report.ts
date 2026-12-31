import { componentAdoption } from './component-adoption.js';
import { componentApiReport } from './component-api.js';
import { auditComponentRules, type ComponentRules } from './component-rules.js';
import type { ComponentCatalog } from './components.js';
import type { TokenDashboard, TokenFile, TokenSnapshot } from './index.js';
import { planDesignMigration } from './migration-planner.js';

type Options = { language?: 'ja' | 'en'; rules?: ComponentRules; historyError?: boolean };

// Only fixed labels and finite numbers reach the document. Never include project
// names, source text, paths, rule payloads or raw diagnostics in a shared report.
function number(n?: number | null) {
  return typeof n === 'number' && Number.isFinite(n) ? String(n) : '—';
}
function percent(n: number | null, total: number) {
  return n === null || !total ? null : Math.round((n * 100) / total);
}

export function designSystemReport(
  summary: TokenDashboard,
  catalog: ComponentCatalog,
  history: TokenSnapshot[] = [],
  options: Options = {},
): TokenFile {
  const ja = options.language === 'ja';
  const t = (en: string, jp: string) => (ja ? jp : en);
  const title = t('Design system report', 'デザインシステムレポート');
  const { audit, usage, accessibility } = summary;
  const adoption = componentAdoption(catalog);
  const api = componentApiReport(catalog);
  const governance = options.rules ? auditComponentRules(catalog, options.rules) : null;
  const plan = planDesignMigration(catalog, summary, options.rules);
  const partial =
    plan.limited ||
    api.limited ||
    adoption.limited ||
    accessibility.limited ||
    accessibility.skipped ||
    governance?.partialApis ||
    audit?.componentsLimited;
  const coverage = t('Token coverage', 'トークン適用率');
  const adoptionLabel = t('Estimated component adoption', 'コンポーネントの推定利用率');
  const adoptionRate = ({ adoption }: TokenSnapshot) =>
    adoption ? percent(adoption.uses, adoption.uses + adoption.candidates) : null;
  const variables = t('Variable usage', '変数の使用率');
  const health = t('Token health', 'トークン健全度');
  const findings = t('Token findings', 'トークンの指摘');
  const ratio = (label: string, covered: number, total: number, rate = percent(covered, total)) =>
    `<article><h3>${label}</h3><strong>${rate === null ? '—' : number(rate) + '%'}</strong><span>${number(covered)} / ${number(total)}</span></article>`;
  const metric = (label: string, value?: number | null) =>
    `<div><dt>${label}</dt><dd>${number(value)}</dd></div>`;
  const previous = history[0],
    latest = history.at(-1);
  function comparison() {
    if (options.historyError) return t('History unavailable.', '履歴を取得できませんでした。');
    if (!previous || !latest || history.length < 2)
      return t(
        'Record at least two snapshots to compare progress.',
        '比較には2件以上の履歴が必要です。',
      );
    function row(
      label: string,
      from: number | null | undefined,
      to: number | null | undefined,
      rate = false,
      comparable = true,
    ) {
      const cell = (value?: number | null) => number(value) + (rate && value != null ? '%' : '');
      const change =
        !comparable || from == null || to == null
          ? '—'
          : (to > from ? '+' : '') + number(to - from) + (rate ? t(' pp', ' ポイント') : '');
      return `<tr><th scope="row">${label}</th><td>${cell(from)}</td><td>${cell(to)}</td><td>${change}</td></tr>`;
    }
    return `<table><thead><tr><th>${t('Metric', '指標')}</th><th>${t('Earliest', '最初')}</th><th>${t('Latest', '直近')}</th><th>${t('Change', '変化')}</th></tr></thead><tbody>
 ${row(coverage, percent(previous.covered, previous.total), percent(latest.covered, latest.total), true)}
 ${row(adoptionLabel, adoptionRate(previous), adoptionRate(latest), true, previous.adoption?.templates === latest.adoption?.templates)}
 ${row(variables, percent(previous.variables, previous.total), percent(latest.variables, latest.total), true)}
 ${row(health, previous.health, latest.health)}
 ${row(findings, previous.findings, latest.findings)}
 ${row(t('Saved tokens', '保存済みトークン'), previous.tokens, latest.tokens)}</tbody></table>`;
  }
  const tasks = plan.tasks;
  const count = (kind: 'replace' | 'tokens' | 'organize') =>
    tasks.reduce((n, item) => (item.kind === kind ? n + item.count : n), 0);
  const action = (priority: number, label: string, n: number) =>
    n > 0 ? `<li><b>P${priority}</b> ${label} · ${number(n)}</li>` : '';
  const actions = [
    action(1, t('Replace deprecated references', '非推奨の部品を置き換える'), count('replace')),
    action(
      1,
      t('Review accessibility findings', 'アクセシビリティの指摘を確認する'),
      accessibility.findings.length,
    ),
    action(
      2,
      t('Tokenize uncovered values in the top files', '優先ファイルの未適用値をトークン化する'),
      count('tokens'),
    ),
    action(2, t('Organize literal values', '直接指定の値を整理する'), count('organize')),
    action(2, t('Check component API diagnostics', '部品の API の指摘を確認する'), api.diagnostics),
    action(
      3,
      t('Compare consolidation pairs', '統合候補の組を比較する'),
      tasks.filter((task) => task.kind === 'consolidate').length,
    ),
  ].join('');
  return {
    name: 'design-system-report.html',
    content: `<!doctype html>
<html lang="${ja ? 'ja' : 'en'}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;color:#20344b;margin:0 auto;max-width:860px;padding:4vw;font-variant-numeric:tabular-nums}
h1{font-size:clamp(24px,4vw,36px);letter-spacing:-.025em}h2{font-size:21px;margin:1.6em 0 .6em}h3{font-size:16px;margin:0}
section,dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));gap:12px}
article{border:1px solid #b8ccd8;padding:16px;border-radius:12px}strong,b{color:#00685c}strong{font-size:34px;margin-right:10px}
dl div{display:flex;justify-content:space-between;border-bottom:1px solid #dce5ed;padding-block:6px}dd{font-weight:700;margin:0}
table{border-collapse:collapse;width:100%;font-size:clamp(12px,3vw,16px)}th,td{border-bottom:1px solid #b8ccd8;padding:8px 2px;text-align:right}th:first-child{text-align:left}
ul{list-style:none;padding:0}li{padding:5px 0}b{margin-right:8px}aside{border-left:4px solid #a35503;padding-left:12px;margin:12px 0}
@media print{body{padding:0;font-size:12px}h2{break-after:avoid}table,article,li{break-inside:avoid}}
</style></head><body><main><h1>${title}</h1>
${partial ? `<aside>${t('Partial results. Check scan limits, unresolved APIs and omitted tasks before drawing conclusions.', '一部の結果のみを表示しています。解析の上限、未解決の API、省略されたタスクを確認してください。')}</aside>` : ''}
${summary.error ? `<aside>${t('Token audit unavailable. Check the saved draft.', 'トークンを監査できません。保存済みの下書きを確認してください。')}</aside>` : ''}
<section>${ratio(variables, usage.covered, usage.total)}
${audit ? ratio(coverage, audit.coverage.covered, audit.coverage.total) : ''}
${ratio(adoptionLabel, adoption.uses, adoption.uses + adoption.candidates, adoption.percent)}</section>
<dl>
${metric(t('Scanned files', '解析ファイル数'), summary.sources)}
${metric(t('Token candidates', 'トークン候補'), summary.candidates)}
${metric(health, audit?.health)}
${metric(findings, audit?.findings)}
${metric(t('Components', 'コンポーネント'), catalog.components.length)}
${metric(t('APIs analyzed', '解析した API'), api.components)}
${metric(t('Component rule findings', '部品のルール違反'), governance?.total)}
${metric(t('Unresolved contrast checks', '未判定のコントラスト'), accessibility.unresolved)}
</dl>
<p>${t('A dash means unavailable. Adoption compares static component uses with matching native elements.', '「—」は未計測です。コンポーネントの推定利用率は、静的な使用箇所と置き換え可能な標準要素から算出します。')}</p>
<h2>${t('Recorded progress', '記録済みの推移')}</h2>${comparison()}
<h2>${t('Next actions', '次に取り組むこと')}</h2>
${actions ? '<ul>' + actions + '</ul>' : t('No actions in the available results.', '今回の結果に該当するアクションはありません。')}
</main></body></html>\n`,
  };
}
