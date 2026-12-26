import { createInterface } from 'node:readline';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { installedBuild, lookupUpdateVersion, updateStatus } from '@tenaoshi/server';
import { applyEdits, modify } from 'jsonc-parser';
import { lockedTenaoshi } from './update-lock.js';
import {
  applyUpdate,
  locateUpdate,
  planUpdate,
  readRollback,
  requireCommittedFiles,
  stageUpdate,
} from './update-project.js';

function print(message: string) {
  console.log(stripVTControlCharacters(message));
}

export async function update(args: string[]) {
  const controller = new AbortController();
  const stop = () => controller.abort(new Error('Update canceled.'));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        check: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        to: { type: 'string' },
        rollback: { type: 'string' },
      },
    });
    if (
      positionals.length > 1 ||
      (values.check && (values['dry-run'] || values.to !== undefined)) ||
      (values.rollback !== undefined &&
        (values.check || values['dry-run'] || values.to !== undefined))
    )
      throw new Error(
        'Usage: tenaoshi update [app-directory] [--check | --dry-run [--to <version>] | --to <version> | --rollback <id>]',
      );

    const target = locateUpdate(positionals[0] ?? process.cwd(), positionals.length === 1);
    const app = target.selected.directory;
    const installed = installedBuild(app);
    print('App: ' + app);
    print('Package manager: ' + target.manager);
    print(
      'Installed: ' +
        (installed ? installed.version + (installed.local ? ' (local)' : '') : 'unconfirmed'),
    );

    if (values.check) {
      const release = await lookupUpdateVersion().catch((error: unknown) => {
        print('npm latest: unconfirmed');
        throw error;
      });
      print('npm latest: ' + release.version);
      print('Update: ' + updateStatus(installed, release, false));
      return true;
    }
    const plan = planUpdate(target);
    if (installed?.local && values.rollback === undefined)
      throw new Error(
        'This app resolves a local Tenaoshi build. Use a registry installation before updating.',
      );
    const rollback =
      values.rollback === undefined ? undefined : readRollback(plan, values.rollback);
    let version: string;
    let integrity: string | undefined;
    if (rollback) {
      const previous = JSON.parse(rollback.bytes[0].toString());
      version = lockedTenaoshi(plan, rollback.bytes[1]).version;
      print(
        'Restore tenaoshi declaration: ' +
          previous[plan.group].tenaoshi +
          ' (locked at ' +
          version +
          ')',
      );
    } else {
      const release = await lookupUpdateVersion(values.to);
      const status = updateStatus(installed, release, false);
      version = release.version;
      integrity = release.integrity;
      print('Public version: ' + version);
      if (values.to === undefined && (status === 'current' || status === 'ahead')) {
        print('Update: ' + status + '. Use --to <version> to select a specific release.');
        return true;
      }
      print('Set ' + plan.group + '.tenaoshi: ' + plan.spec + ' → ' + version);
      print('In an isolated copy: ' + [plan.manager, ...plan.stage].join(' '));
    }
    print('Files: ' + plan.files.map(({ path }) => path).join(', '));
    print('In ' + plan.root + ': ' + [plan.manager, ...plan.install].join(' '));
    print('The install refreshes node_modules with lifecycle scripts disabled.');
    if (values['dry-run']) return true;
    if (!rollback) {
      if (!integrity)
        throw new Error('npm did not provide integrity metadata for the public release.');
      requireCommittedFiles(plan);
      lockedTenaoshi(plan, plan.files[1].bytes);
    }

    controller.signal.throwIfAborted();
    const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
    const closeInput = () => input.close();
    controller.signal.addEventListener('abort', closeInput, { once: true });
    try {
      print(rollback ? 'Restore these files and reinstall? [y/N]' : 'Apply this update? [y/N]');
      const { value } = await input[Symbol.asyncIterator]().next();
      if (!/^(?:y|yes)$/i.test(value?.trim() ?? '')) {
        print('Canceled. No project files changed.');
        return true;
      }
    } finally {
      input.close();
      controller.signal.removeEventListener('abort', closeInput);
    }

    let bytes: Buffer[];
    if (rollback) {
      bytes = rollback.bytes;
    } else {
      const source = plan.files[0].bytes.toString();
      const indentation = /^([ \t]+)"/m.exec(source)?.[1] ?? '  ';
      const manifest = applyEdits(
        source,
        modify(source, [plan.group, 'tenaoshi'], version, {
          formattingOptions: {
            insertSpaces: indentation[0] !== '\t',
            tabSize: indentation.length,
            eol: source.includes('\r\n') ? '\r\n' : '\n',
          },
        }),
      );
      bytes = await stageUpdate(plan, Buffer.from(manifest), controller.signal);
      const staged = lockedTenaoshi(plan, bytes[1]);
      if (staged.version !== version || staged.integrity !== integrity)
        throw new Error(
          'The staged lockfile does not match the integrity of public tenaoshi@' +
            version +
            '. Check the project registry and dependency overrides.',
        );
    }
    const id = await applyUpdate(
      plan,
      bytes,
      controller.signal,
      () => {
        const current = installedBuild(app);
        if (!current || current.local || current.version !== version)
          throw new Error(
            'The installed Tenaoshi does not match the expected version ' + version + '.',
          );
      },
      rollback?.receipt,
    );
    print(
      rollback ? 'Previous dependency files restored.' : 'Updated to tenaoshi@' + version + '.',
    );
    const exec = plan.manager === 'npm' ? 'npm exec --no --' : 'pnpm exec';
    print('From ' + app + ', run ' + exec + ' tenaoshi doctor.');
    print('Stop and restart the app dev server and any separate Tenaoshi editor process.');
    if (!rollback)
      print(
        'To undo from that app, run ' +
          exec +
          ' tenaoshi update . --rollback ' +
          id +
          ' with a CLI that supports update.',
      );
    return true;
  } catch (error) {
    print(error instanceof Error ? error.message : String(error));
    return false;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}
