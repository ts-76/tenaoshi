#!/usr/bin/env node
// Modified from Glide 2.0.4 (Apache-2.0) by ts-76.
import * as fs from 'fs';
import * as path from 'path';

const projectRoot = process.cwd();
const pkgJsonPath = path.join(projectRoot, 'package.json');

console.log(`[Tenaoshi Setup Verifier] Checking project at: ${projectRoot}`);

if (!fs.existsSync(pkgJsonPath)) {
  console.error('❌ No package.json found. Run inside a frontend project root.');
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'));
const deps = { ...pkg.dependencies, ...pkg.devDependencies };

// Check Vite
if (deps['vite']) {
  console.log('✅ Vite detected:', deps['vite']);
} else {
  console.warn('⚠️ Vite not found in package.json. Tenaoshi is optimized for Vite projects.');
}

// Check Tenaoshi
if (deps['tenaoshi']) {
  console.log('✅ tenaoshi detected:', deps['tenaoshi']);
} else {
  console.log('ℹ️ tenaoshi not yet in package.json. (Can also run via npx tenaoshi)');
}

// Check Vite config for plugin
const configCandidates = [
  'vite.config.ts',
  'vite.config.js',
  'vite.config.mjs',
  'astro.config.mjs',
];

let pluginFound = false;
for (const cand of configCandidates) {
  const p = path.join(projectRoot, cand);
  if (fs.existsSync(p)) {
    const content = fs.readFileSync(p, 'utf-8');
    if (content.includes('tenaoshiSourceStamping')) {
      console.log(`✅ tenaoshiSourceStamping plugin configured in ${cand}`);
      pluginFound = true;
    } else {
      console.warn(`⚠️ ${cand} found, but tenaoshiSourceStamping plugin is not yet registered.`);
    }
  }
}

if (!pluginFound) {
  console.log('💡 To configure, add to your vite.config.ts:');
  console.log("   import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';");
  console.log('   plugins: [tenaoshiSourceStamping(), ...]');
}

// Check skills
const skillFolders = ['.agents', '.claude'].filter((dir) =>
  fs.existsSync(path.join(projectRoot, dir, 'skills', 'tenaoshi', 'SKILL.md')),
);
if (skillFolders.length) {
  console.log(
    '✅ Tenaoshi skills installed in: ' + skillFolders.map((dir) => dir + '/skills/').join(', '),
  );
} else {
  console.log('💡 AI skills not installed. Run: npx tenaoshi install-skills');
}

console.log('[Tenaoshi Setup Verifier] Check complete.');
