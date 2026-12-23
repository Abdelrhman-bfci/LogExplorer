'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { uniqueSources } = require('./payloads');
const { analyzeSources } = require('./source-log');

async function analyzeFiles(files) {
  const sources = uniqueSources(files.map(file => path.basename(file)));
  const blobs = await Promise.all(files.map(file => fs.openAsBlob(file)));
  return analyzeSources(blobs, sources);
}

// Keep the original order so duplicate basenames keep their source labels.
// Only combine paths from native pickers in the same window.
function mergeFiles(current, picked) {
  const names = new Map();
  for (const file of [...current, ...picked]) {
    const id = process.platform === 'win32' ? file.toLowerCase() : file;
    if (!names.has(id)) names.set(id, file);
  }
  return [...names.values()];
}

module.exports = { analyzeFiles, mergeFiles };
