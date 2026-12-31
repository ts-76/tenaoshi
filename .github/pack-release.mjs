import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import manifest from '../package.json' with { type: 'json' };

execFileSync(process.execPath, ['scripts/release-notes.mjs', '--check'], { stdio: 'inherit' });
const temp = mkdtempSync(join(tmpdir(), 'tenaoshi-release-'));
try {
  const packed = JSON.parse(
    execFileSync(
      'vp',
      ['pm', 'pack', '--json', '--pack-destination', temp, '--', '--ignore-scripts'],
      {
        encoding: 'utf8',
      },
    ),
  );
  const file = join(temp, 'tenaoshi-' + manifest.version + '.tgz');
  console.log(JSON.stringify(packed, null, 2));
  execFileSync(process.execPath, ['scripts/check-design-tarball.mjs', file], { stdio: 'inherit' });
  const response = await fetch('https://registry.npmjs.org/tenaoshi/' + manifest.version, {
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 200) {
    console.log('Already published. Skipping npm publish dry run.');
  } else if (response.status === 404) {
    execFileSync(
      'npm',
      [
        'publish',
        file,
        '--dry-run',
        '--ignore-scripts',
        '--access',
        'public',
        '--registry=https://registry.npmjs.org/',
      ],
      {
        cwd: temp,
        stdio: 'inherit',
      },
    );
    if (process.argv[2]) copyFileSync(file, process.argv[2]);
  } else {
    throw new Error('Unexpected npm status ' + response.status);
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
