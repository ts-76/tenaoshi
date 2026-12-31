import { createHash, randomUUID } from 'node:crypto';
import {
  lstatSync,
  statSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { frameworkPlan } from './framework-setup.js';
import { writeInitFiles, unchangedInitFile } from './init-files.js';
import { diagnose, inspectConfig, type ViteTarget } from './doctor.js';

function manual(reason: string) {
  return {
    ok: false as const,
    message:
      reason +
      '\nCheck your active Vite config manually. For standalone Vite apps, if absent, add import { tenaoshiSourceStamping } from "tenaoshi/vite-plugin"; and put tenaoshiSourceStamping() first in plugins. For Astro, check vite.plugins in astro.config instead. Run pnpm exec tenaoshi doctor.',
  };
}

// Show the exact lines touched by the two insertions, including when both
// fall on the same line in a compact config.
function preview(file: string, source: string, edits: { start: number; text: string }[]) {
  const lines = ['--- a/' + file, '+++ b/' + file];
  let offset = 0;
  for (const [i, line] of source.split('\n').entries()) {
    const changes = edits.filter((e) => e.start >= offset && e.start <= offset + line.length);
    if (changes.length) {
      let updated = line;
      for (const e of changes) {
        const index = e.start - offset;
        updated = updated.slice(0, index) + e.text + updated.slice(index);
      }
      lines.push(
        '@@ line ' + (i + 1) + ' @@',
        '-' + line,
        ...updated.split('\n').map((v) => '+' + v),
      );
    }
    offset += line.length + 1;
  }
  return stripVTControlCharacters(lines.join('\n').replaceAll('\r', ''));
}

export function planSetup(directory: string, beforeInstall = false) {
  try {
    const root = realpathSync(directory);
    const target: ViteTarget = { beforeInstall };
    const diagnosis = diagnose(root, target);
    const { file, source, insertion } = target;
    if (!file || !source) return manual(diagnosis.message);
    if (diagnosis.status === 'configured') return { ok: true as const, message: diagnosis.message };
    if (!insertion) return manual('Cannot safely edit this configuration.');
    const path = join(root, file);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.nlink !== 1 || !readFileSync(path).equals(Buffer.from(source)))
      return manual('Expected a regular UTF-8 config file.');
    const edits = [{ start: insertion.start, text: insertion.text }];
    if (insertion.importAt !== undefined)
      edits.push({
        start: insertion.importAt,
        text:
          "import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';" +
          (source.includes('\r\n') ? '\r\n' : '\n'),
      });
    let next = source;
    for (const edit of edits) next = next.slice(0, edit.start) + edit.text + next.slice(edit.start);
    if (inspectConfig(next, !!target.astro, undefined, target.frameworkPlugin) !== 'configured')
      return manual('Cannot verify the proposed plugin registration.');
    const hash = createHash('sha256')
      .update(JSON.stringify([root, file, source, next]))
      .digest('hex');
    return {
      ok: true as const,
      message: preview(file, source, edits),
      change: { path, file, source, next, hash, stat },
    };
  } catch {
    return manual('Cannot read or verify the config. Check syntax and permissions.');
  }
}

export function setup(directory: string, approval?: string) {
  try {
    let framework;
    try {
      framework = frameworkPlan(directory);
    } catch {
      return {
        ok: false,
        message: diagnose(directory).message + ' Run tenaoshi doctor for manual setup.',
      };
    }
    if (framework) {
      const { message, hash, changes, inputs, entry } = framework;
      if (!changes.length) return { ok: !approval, message };
      if (!approval)
        return {
          ok: true,
          message: message + '\n\nTo apply this diff, run pnpm exec tenaoshi setup --apply ' + hash,
        };
      if (approval !== hash)
        return { ok: false, message: 'Files changed. Run tenaoshi setup again.' };
      // init can still install this dependency. Standalone setup only writes files.
      try {
        const resolve = createRequire(join(realpathSync(directory), 'package.json')).resolve;
        if (!statSync(resolve(entry)).isFile()) throw new Error();
      } catch {
        return {
          ok: false,
          message:
            'Cannot resolve ' + entry + '. Run tenaoshi init in the app before applying setup.',
        };
      }
      writeInitFiles(changes, () => {
        if (!inputs.every(unchangedInitFile) || frameworkPlan(directory)?.hash !== approval)
          throw Error('Setup changed.');
      });
      return { ok: true, message: 'Updated framework setup. Run pnpm exec tenaoshi doctor.' };
    }
    const plan = planSetup(directory);
    if (!('change' in plan) || !plan.change) return { ok: plan.ok, message: plan.message };
    const { path, file, source, next, hash, stat } = plan.change;
    if (approval === undefined)
      return {
        ok: true,
        message:
          plan.message + '\n\nTo apply this diff, run pnpm exec tenaoshi setup --apply ' + hash,
      };
    if (approval !== hash)
      return manual('Config changed or incorrect hash. Run tenaoshi setup again.');
    const temp = path + '.' + randomUUID() + '.tmp';
    writeFileSync(temp, next, { flag: 'wx', mode: stat.mode });
    try {
      const current = lstatSync(path);
      if (
        current.ino !== stat.ino ||
        current.dev !== stat.dev ||
        current.nlink !== 1 ||
        !readFileSync(path).equals(Buffer.from(source))
      )
        return manual('Config changed. Run tenaoshi setup again.');
      renameSync(temp, path);
    } finally {
      try {
        unlinkSync(temp);
      } catch {
        /* Already renamed. */
      }
    }
    return { ok: true, message: 'Updated ' + file + '. Run pnpm exec tenaoshi doctor.' };
  } catch {
    return manual('Cannot read, verify or update the config. Check syntax and permissions.');
  }
}
