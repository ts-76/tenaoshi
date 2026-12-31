#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs, isDeepStrictEqual } from 'node:util';
import { figmaSyncPlan } from './dist/index.js';

const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
async function main() {
  const { values } = parseArgs({
    options: {
      tokens: { type: 'string', default: 'figma-variables.json' },
      local: { type: 'string' },
      file: { type: 'string' },
      apply: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(
      'tenaoshi-figma-sync --tokens figma-variables.json (--local variables.json | --file FILE_KEY [--apply review.json])',
    );
    return;
  }
  if (
    !!values.local === !!values.file ||
    (values.local && values.apply) ||
    (values.file && !/^[a-zA-Z0-9_-]+$/.test(values.file)) ||
    values.apply === ''
  )
    throw Error('Invalid arguments. See --help.');
  const tokens = json(values.tokens);
  async function request(payload) {
    const key = process.env.FIGMA_TOKEN;
    if (!key) throw Error('Set FIGMA_TOKEN to use the Figma API.');
    const url =
      'https://api.figma.com/v1/files/' + values.file + '/variables' + (payload ? '' : '/local');
    const response = await fetch(url, {
      method: payload ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: { 'X-Figma-Token': key, 'Content-Type': 'application/json' },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    if (!response.ok) throw Error('Figma API returned ' + response.status);
    const result = await response.json();
    if (result.error) throw Error('Figma rejected the request.');
    return result;
  }
  const plan = {
    file: values.file ?? null,
    ...figmaSyncPlan(tokens, values.local ? json(values.local) : await request()),
  };
  if (values.apply) {
    if (!isDeepStrictEqual(json(values.apply), plan)) throw Error('Plan changed. Review again.');
    if (plan.changes.length) {
      await request(plan.payload);
      if (figmaSyncPlan(tokens, await request()).changes.length)
        throw Error('Update sent but verification still shows differences. Review again.');
    }
    console.log('Verified ' + plan.changes.length + ' mode value changes.');
  } else console.log(JSON.stringify(plan, null, 2));
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 2;
});
