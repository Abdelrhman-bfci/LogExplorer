'use strict';

// Run after Electron Packager. Only remove files owned by this installation.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { version } = require('../package.json');
const commit = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { encoding: 'utf8' }).trim();
const output = path.resolve(__dirname, '../dist-electron');
const root = path.join(output, 'Flowline-win32-x64');
const manifest = [];
let bytes = 0;

function inventory(folder) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    const relative = path.relative(root, file).split(path.sep).join('\\');
    if (/["$*?\r\n]/.test(relative) || entry.isSymbolicLink()) throw new Error('Invalid installer path ' + relative);
    if (entry.isDirectory()) inventory(file);
    else bytes += fs.statSync(file).size;
    manifest.push('  ' + (entry.isDirectory() ? 'RMDir' : 'Delete') + ' "$INSTDIR\\' + relative + '"');
  }
}

inventory(root);
fs.writeFileSync(path.join(output, 'remove.nsh'), manifest.join('\n') + '\n');
fs.copyFileSync(path.join(__dirname, 'setup.nsi'), path.join(output, 'setup.nsi'));
const prefix = process.platform === 'win32' ? '/' : '-';
const defines = ['VERSION=' + version, 'COMMIT=' + commit, 'SIZE_KB=' + Math.ceil(bytes / 1024)];
execFileSync('makensis', [prefix + 'V3', ...defines.map(d => prefix + 'D' + d), 'setup.nsi'],
  { cwd: output, stdio: 'inherit' });
