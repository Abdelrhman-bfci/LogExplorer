#!/usr/bin/env node
'use strict';

// Package Flowline for Windows x64 with @electron/packager.
//
//   node scripts/build-windows.mjs              normal build (Cursor included)
//   node scripts/build-windows.mjs --no-cursor  variant without the Cursor
//                                               integration
//
// --out <dir> sets the output folder (default dist-electron).
//
// The variant build rewrites build-flags.js, package.json and index.html and
// leaves the Cursor-only modules out of the package. Every edited file is
// restored afterwards, so the working tree is left as it was.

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
const indexFile = path.join(root, 'index.html');

const variantFlags = "'use strict';\n\n// Written by scripts/build-windows.mjs for a --no-cursor build.\nmodule.exports = { cursor: false };\n";

// Lines that carry the Cursor integration into the renderer. Each must match
// exactly one line, so a rename in index.html fails the build instead of
// silently shipping the UI.
const cursorMarkup = [
  /<link rel="stylesheet" href="fix-view[.]css">/,
  /id="cursor-settings"/,
  /<script src="fix-view[.]js"><\/script>/
];

// Modules that only serve the Cursor integration.
const cursorModules = ['fix-view.js', 'fix-view.css', 'cursor-agent.js', 'issue-fixes.js', 'fix-git.js'];
// The README documents the Cursor feature, so it is not shipped in the variant.
const variantDocs = ['README.md'];

function withoutCursorMarkup(source) {
  const lines = source.split('\n');
  for (const pattern of cursorMarkup) {
    const hit = lines.find(line => pattern.test(line));
    const count = lines.filter(line => pattern.test(line)).length;
    if (count !== 1) throw new Error('index.html: expected one matching line for ' + pattern + ', found ' + count);
    lines.splice(lines.indexOf(hit), 1);
  }
  return lines.join('\n');
}

const ignore = '[.]log$|^/[.]temp|^/[.]env|[.]test[.]js$|^/smoke-(fixes|history)[.]js$' +
  (noCursor
    ? '|^/node_modules/@cursor|^/node_modules/@statsig' +
      [...cursorModules, ...variantDocs].map(name => '|^/' + name.replace('.', '[.]') + '$').join('')
    : '');
const packager = [
  '--yes', '@electron/packager@20.3.1', '.', 'Flowline',
  '--platform=win32', '--arch=x64', '--out', out, '--overwrite',
  ...(noCursor ? [] : ['--asar.unpackDir=**/sdk-win32-x64']),
  `--ignore=${ignore}`
];

const originals = new Map([
  [flagFile, fs.readFileSync(flagFile)],
  [packageFile, fs.readFileSync(packageFile)],
  [indexFile, fs.readFileSync(indexFile)]
]);
const restore = () => { for (const [file, data] of originals) fs.writeFileSync(file, data); };

try {
  if (noCursor) {
    fs.writeFileSync(flagFile, variantFlags);
    const pkg = JSON.parse(originals.get(packageFile));
    delete pkg.dependencies['@cursor/sdk'];
    pkg.description = 'Local EJB log explorer';
    fs.writeFileSync(packageFile, JSON.stringify(pkg, null, 2) + '\n');
    fs.writeFileSync(indexFile, withoutCursorMarkup(originals.get(indexFile).toString('utf8')));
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
