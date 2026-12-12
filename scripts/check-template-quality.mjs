import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import parseHTML from 'html-dom-parser';
import postcss from 'postcss';

// Evaluation only. Report source locations, never suggested deletions.
export function inspectQuality(file, source) {
  const findings = [];
  if (/\.css$/i.test(file)) {
    postcss.parse(source, { from: file }).walkRules((rule) => {
      const seen = new Map();
      for (const node of rule.nodes) {
        if (node.type === 'comment') continue;
        if (node.type !== 'decl') {
          seen.clear();
          continue;
        }
        const key = JSON.stringify([node.prop, node.value, node.important === true]);
        const first = seen.get(key);
        const { line, column } = node.source.start;
        if (first)
          findings.push({
            file,
            line,
            column,
            kind: 'duplicate-declaration',
            reason: `${node.prop} repeats the declaration at ${first.line}:${first.column} in the same rule.`,
          });
        else seen.set(key, { line, column });
      }
    });
  } else if (/\.html$/i.test(file)) {
    // htmlparser2 implicitly closes the paragraph at the opening div.
    // An omitted </p> is legal. Require the extra closing tag as evidence.
    const pending = parseHTML(source, { withStartIndices: true, withEndIndices: true });
    const starts = [0];
    for (let i = 0; i < source.length; i++) if (source[i] === '\n') starts.push(i + 1);
    while (pending.length) {
      const node = pending.pop();
      if (node.type !== 'tag') continue;
      for (const child of node.children) pending.push(child);
      if (node.name !== 'div' || node.prev?.name !== 'p' || node.prev.endIndex < node.startIndex)
        continue;
      if (!/^\s*<\/p\s*>/i.test(source.slice(node.endIndex + 1))) continue;
      const line = starts.findLastIndex((start) => start <= node.startIndex) + 1;
      findings.push({
        file,
        line,
        column: node.startIndex - starts[line - 1] + 1,
        kind: 'paragraph-repair',
        reason:
          '<div> closes the preceding <p> before its explicit end tag. Check the rendered structure.',
      });
    }
    findings.reverse();
  } else throw new Error('Choose a standalone .css or .html file.');
  return findings;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length < 3) throw new Error('Pass one or more .css or .html files.');
  for (const file of process.argv.slice(2)) {
    const source = readFileSync(file, 'utf8');
    console.log(JSON.stringify({ file, findings: inspectQuality(file, source) }));
  }
}
