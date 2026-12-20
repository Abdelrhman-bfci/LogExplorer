'use strict';
const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { isUtf8 } = require('node:buffer');

const maxFile = 1024 * 1024;
const maxSnapshot = 64 * maxFile;

// Always use the selected working tree. Never interpolate issue text into commands.
function git(cwd, args, { input, env, bytes, signal } = {}) {
  const vars = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1' };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'CURSOR_API_KEY', 'GROK_BUILD_API_KEY']) delete vars[key];
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, {
      cwd, windowsHide: true, env: { ...vars, ...env }, encoding: 'buffer',
      maxBuffer: maxSnapshot + 4 * maxFile, timeout: 120000, signal
    }, (err, stdout, stderr) => {
      if (!err) return resolve(bytes ? stdout : stdout.toString().trimEnd());
      // Git errors can include credential-bearing URLs or entire file contents.
      const message = stderr?.toString() || '';
      if (err.code === 'ENOENT') return reject(new Error('Check the repository folder and install Git on PATH.'));
      if (/identity unknown|auto-detect email/i.test(message)) return reject(new Error('Configure your Git user.name and user.email, then retry.'));
      if (args[0] === 'check-ref-format') return reject(new Error('Enter a valid Git branch name.'));
      if (args[0] === 'rev-parse') return reject(new Error('Choose a Git working folder with at least one commit.'));
      if (args.includes('ls-remote') || args.includes('push')) return reject(new Error('Git could not publish to the remote. Check your Git credentials, connection and branch permissions. Your commit is local.'));
      reject(new Error('Git could not run ' + args[0] + '. Check the repository, Git configuration and file permissions.'));
    });
    child.stdin.on('error', () => {}); // Git may exit before consuming stdin.
    child.stdin.end(input);
  });
}

function remoteLabel(url) {
  if (path.isAbsolute(url)) return url;
  try {
    const parsed = new URL(url);
    return parsed.protocol + '//' + parsed.host + parsed.pathname;
  } catch {
    return url.split(/[?#]/)[0].replace(/^.*@/, '');
  }
}

async function inspectRepo(folder) {
  const root = await git(folder, ['rev-parse', '--show-toplevel']);
  const [branch, head, status, names] = await Promise.all([
    git(root, ['branch', '--show-current']), git(root, ['rev-parse', '--verify', 'HEAD']),
    git(root, ['status', '--porcelain=v1', '--untracked-files=normal']), git(root, ['remote'])
  ]);
  if (!branch) throw new Error('Check out a local branch first. HEAD is detached.');
  const remotes = [];
  for (const name of names.split('\n').filter(n => /^[a-z0-9_][\w.-]*$/i.test(n))) {
    const url = await git(root, ['remote', 'get-url', '--push', '--all', name]);
    if (url && !url.includes('\n')) remotes.push({ name, label: remoteLabel(url), url });
  }
  return { root, branch, head, dirty: !!status, remotes };
}

function publicRepo(repo) {
  const { root, branch, head, dirty } = repo;
  return { root, branch, head, dirty, remotes: repo.remotes.map(({ name, label }) => ({ name, label })) };
}

function checkBase(repo, expected) {
  if (repo.root !== expected.root || repo.branch !== expected.branch || repo.head !== expected.head) {
    throw new Error('The checked-out branch or commit changed. Reopen the issue to prepare a fresh fix.');
  }
  if (repo.dirty) throw new Error('Commit or stash local changes, including untracked files, then retry.');
}

async function checkTarget(repo, branch) {
  if (typeof branch !== 'string' || branch.length > 180 || !/^[a-z0-9_][\w./-]*$/i.test(branch) || branch === 'HEAD') {
    throw new Error('Use letters, digits, dots, underscores, slashes or dashes in the branch name.');
  }
  await git(repo.root, ['check-ref-format', '--branch', branch]);
  if (branch !== repo.branch) {
    const taken = await git(repo.root, ['branch', '--list', '--ignore-case', branch]);
    if (taken) throw new Error('That branch already exists. Choose a new name or check it out first.');
  }
}

// Allow source code and test files only. In particular, never mount a log, a
// local settings file, a symlink, a Git control file or a submodule.
function sourcePath(file) {
  return file.length < 500 && !/[\\:\x00-\x1f\x7f<>|"?*\u202a-\u202e\u2066-\u2069]/.test(file) &&
    file.split('/').every(part => part && !part.startsWith('.') && !/[ .]$/.test(part) &&
      !/^(?:node_modules|target|dist|build|vendor|logs?|con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)) &&
    !/(?:secret|password|credential|private[-_]?key|\.min\.)/i.test(file) &&
    /\.(?:java|kt|scala|groovy|jsp|js|mjs|cjs|ts|tsx|jsx|cs|py|go|rs|rb|php|cpp|c|h)$/i.test(file);
}

async function sources(repo) {
  const records = (await git(repo.root, ['ls-tree', '-rlz', repo.head])).split('\0');
  const files = new Map();
  let total = 0;
  for (const row of records) {
    const match = /^(100644|100755) blob ([0-9a-f]+) +([0-9]+)\t(.+)$/.exec(row);
    if (!match || !sourcePath(match[4]) || match[4].includes('\uFFFD') || +match[3] > maxFile) continue;
    const [, mode, oid, size, name] = match;
    files.set(name, { mode, oid, size: Number(size) });
    total += Number(size);
  }
  if (!files.size) throw new Error('No supported source files found in this commit. Check the selected project.');
  if (total > maxSnapshot || files.size > 30000) throw new Error('This project exceeds 64 MiB or 30,000 eligible source files. Select a smaller repository.');
  return files;
}

// Read the exact committed blobs shown in the preview, even if files on disk change.
async function readSources(root, files, signal) {
  const input = [...files.values()].map(f => f.oid + '\n').join('');
  const data = await git(root, ['cat-file', '--batch'], { input, bytes: true, signal });
  let offset = 0;
  const result = new Map();
  for (const [name, file] of files) {
    const end = data.indexOf(10, offset);
    if (data.toString('ascii', offset, end) !== file.oid + ' blob ' + file.size) throw new Error('Cannot read the selected commit.');
    const contents = data.subarray(end + 1, end + 1 + file.size);
    if (isUtf8(contents) && !contents.includes(0)) result.set(name, contents.toString());
    offset = end + file.size + 2;
  }
  if (!result.size) throw new Error('No UTF-8 source files available for review.');
  return result;
}

// Build a canonical Git patch in a private index and object store. Neither the
// working tree nor its real index is written while Cursor generates a proposal.
async function makePatch(plan, changes, temp) {
  const { root, head, files } = plan;
  if (!changes.size) return null;
  if (changes.size > 40) throw new Error('The proposal touches over 40 files. Ask for a smaller fix.');
  const objects = await git(root, ['rev-parse', '--path-format=absolute', '--git-path', 'objects']);
  const dir = path.join(temp, 'objects');
  await fs.mkdir(dir);
  const env = { GIT_INDEX_FILE: path.join(temp, 'index'), GIT_OBJECT_DIRECTORY: dir, GIT_ALTERNATE_OBJECT_DIRECTORIES: objects };
  const run = (args, input) => git(root, args, { env, input });
  await run(['read-tree', head]);
  let entries = '';
  for (const [file, text] of changes) {
    if (!sourcePath(file) || typeof text !== 'string' || text.includes('\0') || Buffer.byteLength(text) > maxFile) {
      throw new Error('Cursor proposed an unsupported file. Ask for a smaller source-only change.');
    }
    if (!files.has(file)) {
      const existing = await git(root, ['--literal-pathspecs', 'ls-tree', head, '--', file]);
      if (existing) throw new Error('Cursor tried to change a file outside the preview.');
    }
    const hash = await run(['hash-object', '-w', '--stdin'], text);
    entries += (files.get(file)?.mode || '100644') + ' ' + hash + '\t' + file + '\0';
  }
  await run(['update-index', '-z', '--index-info'], entries);
  const tree = await run(['write-tree']);
  const patch = await git(root, ['-c', 'core.quotePath=false', 'diff', '--cached', '--no-color', '--no-ext-diff',
    '--no-textconv', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/', '--no-relative', head, '--'], { env, bytes: true });
  if (!patch.length) return null;
  if (Buffer.byteLength(patch) > maxFile || /^Binary files /m.test(patch)) throw new Error('Only text diffs under 1 MiB can be reviewed. Ask for a smaller change.');
  const diff = patch.toString();
  await git(root, ['apply', '--check', '--index', '--whitespace=nowarn'], { input: diff });
  return { tree, diff };
}

async function propose(plan, solve, signal) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'flowline-'));
  try {
    const original = await readSources(plan.root, plan.files, signal);
    const { changes, summary } = await solve({ original, temp, signal });
    signal.throwIfAborted();
    const patch = await makePatch(plan, changes, temp);
    signal.throwIfAborted();
    return { ...patch, summary };
  } finally {
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function commitFix(plan, message) {
  const { root, target, head, tree, diff } = plan;
  if (!diff || !tree) throw new Error('Generate a fix and review its diff first.');
  if (typeof message !== 'string' || !message.trim() || message.length > 200 || /[\x00-\x1f]/.test(message)) throw new Error('Enter a one-line commit message.');
  const run = args => git(root, args);
  if (!plan.staged) {
    const repo = await inspectRepo(root);
    checkBase(repo, plan);
    await checkTarget(repo, target);
    await run(['var', 'GIT_AUTHOR_IDENT']);
    await run(['var', 'GIT_COMMITTER_IDENT']);
    for (const marker of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer']) {
      const file = await run(['rev-parse', '--path-format=absolute', '--git-path', marker]);
      if (await fs.stat(file).catch(() => null)) throw new Error('Finish the current Git operation before applying a fix.');
    }
    await git(root, ['apply', '--check', '--index', '--whitespace=nowarn'], { input: diff });
    if (target !== repo.branch) await run(['switch', '-c', target, head]);
    checkBase(await inspectRepo(root), { ...plan, branch: target });
    await git(root, ['apply', '--index', '--whitespace=nowarn'], { input: diff });
    plan.staged = true;
  }
  if (await run(['rev-parse', 'HEAD']) !== head || await run(['branch', '--show-current']) !== target ||
      await run(['write-tree']) !== tree) throw new Error('The branch or staged changes differ from the review. Inspect your working tree in Git.');
  try {
    await run(['commit', '-m', message.trim()]);
  } catch {
    throw new Error('Changes are staged locally. Check Git hooks, signing and identity before retrying the commit.');
  }
  const commit = await run(['rev-parse', 'HEAD']);
  await verifyCommit(plan, commit);
  return commit;
}

async function verifyCommit(plan, commit) {
  const info = await git(plan.root, ['show', '-s', '--format=%T %P', commit]);
  if (info !== plan.tree + ' ' + plan.head) throw new Error('The local commit differs from the reviewed changes. Inspect it in Git before publishing.');
}

async function pushFix(plan) {
  const { root, target, remote, commit } = plan;
  if (!commit || !remote) throw new Error('A reviewed local commit and push remote are required.');
  const repo = await inspectRepo(root);
  checkBase(repo, { root, head: commit, branch: target });
  await verifyCommit(plan, commit);
  if (repo.remotes.find(r => r.name === remote.name)?.url !== remote.url) throw new Error('The remote changed after review. Verify the destination in Git.');
  const ref = 'refs/heads/' + target;
  // ls-remote normally looks at the fetch URL. Probe the actual push URL,
  // keeping any embedded credentials off the command line and out of errors.
  const alias = 'flowline-' + randomUUID();
  const refs = await git(root, ['--config-env=remote.' + alias + '.url=FLOWLINE_PUSH_URL',
    'ls-remote', '--heads', alias, ref], { env: { FLOWLINE_PUSH_URL: remote.url } });
  const existing = refs.split('\t')[0];
  if (existing && existing !== commit && (target !== plan.branch || existing !== plan.head)) {
    throw new Error('The remote branch already exists or has changed. Your commit remains local. Reconcile the branch in Git.');
  }
  if (await git(root, ['remote', 'get-url', '--push', '--all', remote.name]) !== remote.url) {
    throw new Error('The push address changed. Check the remote in Git.');
  }
  await git(root, ['-c', 'remote.' + remote.name + '.mirror=false', 'push', '--no-follow-tags',
    '--recurse-submodules=no', remote.name, commit + ':' + ref]);
}

module.exports = { inspectRepo, publicRepo, checkBase, checkTarget, sources, propose, commitFix, pushFix, sourcePath };
