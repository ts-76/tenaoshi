import { tokenHealth, type TokenBaseline, type TokenDrift } from './drift.js';
import type { TokenSnapshot } from './index.js';
import type { expand } from './export.js';

type Rows = ReturnType<typeof expand>;
const escape = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

function sample(row: Rows[number], mode: 'light' | 'dark') {
  const cell = row[mode];
  if (!cell) return '<td>—</td>';
  const value = escape(cell.value);
  const ref = cell.ref ? '<small>← ' + escape(cell.ref) + '</small>' : '';
  const demo = () => {
    if (value.startsWith('--') || value.startsWith('$')) return '';
    switch (row.category) {
      case 'color':
        return '<i style="background-color:' + value + '"></i>';
      case 'radius':
        return '<i style="border-radius:' + value + '"></i>';
      case 'spacing':
        return '<i style="width:' + value + '"></i>';
      case 'font-size':
      case 'font-weight':
      case 'line-height':
        return (
          '<span style="' +
          row.category +
          ':' +
          value +
          '">Aa 123' +
          (row.category === 'line-height' ? '<br>Aa 123' : '') +
          '</span>'
        );
    }
  };
  return '<td>' + demo() + '<code>' + value + '</code>' + ref + '</td>';
}

// Only validated scalar values from expand() enter style attributes.
export function htmlCatalog(rows: Rows) {
  const sections = [...new Set(rows.map((row) => row.category))].map((category) => {
    const items = rows
      .filter((row) => row.category === category)
      .map(
        (row) =>
          '<tr><th scope="row"><code>' +
          escape(row.name) +
          '</code><small>' +
          escape(row.level) +
          '</small></th>' +
          sample(row, 'light') +
          sample(row, 'dark') +
          '</tr>',
      )
      .join('\n');
    return (
      '<section><h2>' +
      escape(category) +
      '</h2><table><thead><tr><th>Token</th><th>Light</th><th>Dark</th></tr></thead><tbody>' +
      items +
      '</tbody></table></section>'
    );
  });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Design tokens</title>
<style>
body{max-width:960px;margin:auto;padding:4vw;font:16px/1.5 system-ui,sans-serif;color:#202b37}
h1{font-size:clamp(2rem,6vw,3.5rem);letter-spacing:-.045em}
h2{text-transform:capitalize;margin-top:2em}
table{border-collapse:collapse;table-layout:fixed;width:100%;text-align:left}
th,td{padding:12px 1vw;border-top:1px solid #c6cdd5;overflow-wrap:anywhere}
td:last-child,thead th:last-child{background:#202b37;color:#fff}
small{display:block;opacity:.75;font-weight:400}
i,span{display:block;max-width:100%;max-height:7em;overflow:hidden;margin-bottom:6px}
i{background:#7794cd;height:32px;box-shadow:inset 0 0 0 1px #8886}
tr{break-inside:avoid}
</style></head><body><h1>Design tokens</h1>${sections.join('\n')}</body></html>`;
}

export function adoptionReport(
  current: TokenBaseline,
  drift?: TokenDrift | null,
  history: TokenSnapshot[] = [],
) {
  const { covered, total, findings } = current;
  const coverage = (n: number, total: number) =>
    total ? ((100 * n) / total).toFixed(1) + '%' : '—';
  const table = (headers: string[], rows: (string | number)[][]) =>
    '<table><thead><tr>' +
    headers.map((h) => '<th>' + escape(h) + '</th>').join('') +
    '</tr></thead><tbody>' +
    rows
      .map(
        (row) =>
          '<tr>' + row.map((cell) => '<td>' + escape(String(cell)) + '</td>').join('') + '</tr>',
      )
      .join('') +
    '</tbody></table>';
  const literal = findings.filter((f) => f.issue === 'literal').length;
  const files = new Map<string, number>();
  for (const f of findings) files.set(f.file, (files.get(f.file) ?? 0) + 1);
  const list = (rows: TokenBaseline['findings']) =>
    table(
      ['Location', 'Issue', 'Property', 'Value'],
      rows.map((f) => [f.file + ':' + f.line + ':' + f.column, f.issue, f.property, f.value]),
    );
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><title>Design system adoption</title>
 <style>body{max-width:960px;margin:auto;padding:4vw;color:#192b3d;font:16px/1.55 system-ui}h1{font-size:clamp(2rem,5vw,3rem);letter-spacing:-.04em}h2{margin-top:2em}section{display:flex;flex-wrap:wrap;gap:1rem}article{flex:1;min-width:130px;background:#eef4fa;padding:1rem;border-radius:12px}strong{display:block;font-size:1.8rem}table{border-collapse:collapse;table-layout:fixed;width:100%;text-align:left}td,th{overflow-wrap:anywhere;border-bottom:1px solid #c5d2df;padding:.6em}tr,article{break-inside:avoid}progress{width:100%;accent-color:#117468}</style></head><body>
 <h1>Design system adoption</h1><section><article>Token coverage<strong>${coverage(covered, total)}</strong>${covered} / ${total} uses</article><article>Health score<strong>${tokenHealth(current).toFixed(1)} / 100</strong>Matching literals earn half credit</article><article>Open findings<strong>${findings.length}</strong>${literal} matching literals</article></section>
 <progress aria-label="Token coverage" value="${Number(covered)}" max="${Number(total)}"></progress>
 ${drift ? '<h2>Change from baseline</h2>' + table(['New', 'Resolved', 'Coverage Δ (pp)', 'Health Δ'], [[drift.added.length, drift.resolved.length, drift.coverageDelta.toFixed(2), drift.healthDelta.toFixed(2)]]) : ''}
 ${
   history.length
     ? '<h2>Recorded progress</h2>' +
       table(
         ['Recorded at', 'Coverage', 'Component adoption', 'Health', 'Findings'],
         history.map((h) => [
           h.recordedAt,
           h.covered === null ? '—' : coverage(h.covered, h.total),
           h.adoption ? coverage(h.adoption.uses, h.adoption.uses + h.adoption.candidates) : '—',
           h.health ?? '—',
           h.findings ?? '—',
         ]),
       )
     : ''
 }
 <h2>Files to review</h2>${table(
   ['File', 'Findings'],
   [...files].sort((a, b) => b[1] - a[1]),
 )}
 <h2>Open findings</h2>${list(findings)}</body></html>`;
}
