#!/usr/bin/env node
'use strict';

// Package Flowline for Windows x64 with @electron/packager.
//
//   node scripts/build-windows.mjs              normal build (Cursor included)
//   node scripts/build-windows.mjs --no-cursor  variant without the Cursor
//                                               integration and its SDK
//
// --out <dir> sets the output folder (default dist-electron). The variant
// build writes build-flags.js and package.json for the duration of the run and
// restores both afterwards, so the working tree is left as it was.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const noCursor = args.includes('--no-cursor');
const outIndex = args.indexOf('--out');
const out = outIndex >= 0 ? args[outIndex + 1] : 'dist-electron';
const root = process.cwd();
const flagFile = path.join(root, 'build-flags.js');
const packageFile = path.join(root, 'package.json');

const variantFlags = "'use strict';\n\n// Written by scripts/build-windows.mjs for a --no-cursor build.\nmodule.exports = { cursor: false };\n";
const ignore = '[.]log$|^/[.]temp|^/[.]env|[.]test[.]js$|^/smoke-(fixes|history)[.]js$' +
  (noCursor ? '|^/node_modules/@cursor|^/node_modules/@statsig' : '');
const packager = [
  '--yes', '@electron/packager@20.3.1', '.', 'Flowline',
  '--platform=win32', '--arch=x64', '--out', out, '--overwrite',
  ...(noCursor ? [] : ['--asar.unpackDir=**/sdk-win32-x64']),
  `--ignore=${ignore}`
];

const originals = new Map([
  [flagFile, fs.readFileSync(flagFile)],
  [packageFile, fs.readFileSync(packageFile)]
]);
const restore = () => { for (const [file, data] of originals) fs.writeFileSync(file, data); };

try {
  if (noCursor) {
    fs.writeFileSync(flagFile, variantFlags);
    const pkg = JSON.parse(originals.get(packageFile));
    delete pkg.dependencies['@cursor/sdk'];
    fs.writeFileSync(packageFile, JSON.stringify(pkg, null, 2) + '\n');
    console.log('Building without the Cursor integration.');
  }
  const run = spawnSync('npx', packager, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (run.error) throw run.error;
  if (run.status !== 0) process.exitCode = run.status ?? 1;
} finally {
  restore();
}

if (!process.exitCode) {
  console.log('Packaged ' + path.join(out, 'Flowline-win32-x64'));
}
