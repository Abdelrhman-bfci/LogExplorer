# Cursor integration

Flowline can send a selected issue to Cursor and review the patch it proposes. Everything before the request is local; the request itself sends code and issue text to Cursor's API, so it is off by default and needs your key.

## Requirements

- Git on `PATH`.
- A local checkout of the project you want to fix, on a branch with at least one commit, with no uncommitted or untracked changes.
- Git `user.name` and `user.email` configured, and credentials for the remote if you intend to push.
- A Cursor API key, entered in settings or set as `CURSOR_API_KEY` before starting Flowline.

## Steps

1. **Cursor** in the top bar opens the settings panel.
2. **Choose folder** picks the repository. Flowline runs `git rev-parse --show-toplevel`, refuses a detached HEAD, and lists the available push remotes. Choose one, or **Local commits only**.
3. Save the repository, branch, remote and model. The default model is `composer-2.5`; **Test key & load models** asks Cursor for the model IDs your key can use.
4. **Remember API key on this device** is on by default. The key is encrypted with Electron `safeStorage` and written to `cursor-settings.json` in the app data folder. If the platform cannot encrypt (for example a Linux desktop with only the basic-text backend), the option is unavailable and the key lives in memory for the session. **Remove key** deletes the stored copy.
5. Open **Issues → Solve with Cursor** on an exception or a failed response. The evidence drawer shows the issue text and the list of source files that will be sent; you can edit the text and deselect files. Filtering the file list does not change the selection.
6. Choose a branch. The default is `codex/fix-<slug>-<timestamp>`; **Current branch** applies the patch to the branch you are on.
7. **Solve with Cursor** starts the request. You can cancel it, or close the drawer and reopen it from the top bar. The request times out after 10 minutes and then applies nothing.
8. Review the diff file by file and edit the one-line commit message. **Discard** leaves the repository untouched. **Apply & commit locally** switches to the target branch and commits.
9. **Push to \<remote\>/\<branch\>** or **Keep local**.

One proposal is kept in memory at a time. Closing the app ends the review; commits that were already made stay.

## What leaves the machine

The request contains:

- The issue context you see and can edit: message code, status, status message, exception classes, service, endpoint and the source locations from the request thread.
- The committed contents of the selected source files.

It does not contain raw log lines, payload bodies, request UIDs, configuration values, other files, Git history or your API key beyond the authentication of the request. The model receives an in-memory copy of `/repo` and can search, read, grep and edit inside it.

Only authorize code you are allowed to share, and check the selected files for secrets before you send.

## Limits

| Limit | Value | Where it comes from |
| --- | --- | --- |
| Eligible files | 30,000 | `fix-git.js` `sources()` |
| Total snapshot size | 64 MiB | same |
| Single file size | 1 MiB | `maxFile` |
| Changed files per proposal | 40 | `makePatch()` |
| Diff size | 1 MiB, text only | `makePatch()` |
| Issue context | 8,000 characters | `issue-fixes.js` `solve()` |
| Commit message | 200 characters, single line | `commitFix()` |
| Agent steps | 40 | `cursor-agent.js` |
| Request timeout | 10 minutes | `issue-fixes.js` `solve()` |

Eligible files are those with these extensions: `java`, `kt`, `scala`, `groovy`, `jsp`, `js`, `mjs`, `cjs`, `ts`, `tsx`, `jsx`, `cs`, `py`, `go`, `rs`, `rb`, `php`, `cpp`, `c`, `h`. Anything under a dot-directory, `node_modules`, `target`, `dist`, `build`, `vendor`, `logs`, a Windows device name, or a path containing `secret`, `password`, `credential`, `private-key` or `.min.` is skipped. Symlinks, submodules, XML, properties and binaries are never mounted.

## Git safety

- The patch is built in a private index and object directory under a temporary folder; the working tree is not touched while Cursor works.
- Before applying, Flowline re-reads the repository and requires the same root, branch and HEAD that were reviewed, and a clean working tree.
- The target branch must not already exist unless it is the current branch, and it must pass `git check-ref-format`.
- Merge, rebase, cherry-pick and revert states block applying a fix.
- The commit is verified to have exactly the reviewed tree and the reviewed head as its parent.
- The push uses the exact push URL shown in review, re-checks it, refuses to overwrite an existing remote branch with different content, pushes `--no-follow-tags --recurse-submodules=no`, and never forces.
- If the commit fails because of a hook, signing or identity, the changes stay staged and the app says so.

## Errors you may see

| Message | Cause |
| --- | --- |
| `Choose the EJB repository in Cursor settings.` | No repository saved yet |
| `Check the repository folder and install Git on PATH.` | `git` is not executable |
| `Configure your Git user.name and user.email, then retry.` | Git has no identity |
| `Check out a local branch first. HEAD is detached.` | Detached HEAD |
| `Commit or stash local changes, including untracked files, then retry.` | Dirty working tree |
| `That branch already exists. Choose a new name or check it out first.` | Target branch taken |
| `This project exceeds 64 MiB or 30,000 eligible source files. Select a smaller repository.` | Snapshot limit |
| `No supported source files found in this commit. Check the selected project.` | Nothing with an eligible extension |
| `Enter a Cursor API key in settings first.` | No key in the field, session, file or `CURSOR_API_KEY` |
| `Cannot unlock the saved key. Remove it or enter a new one.` | The saved key cannot be decrypted on this machine or user account |
| `Encrypted storage is unavailable. Use a session key.` | You asked to remember the key on a platform without encryption |
| `Cursor denied access. Check the API key and account permissions.` | 401/403 from Cursor |
| `Cursor reached a usage or run limit. Check your plan or narrow the task.` | Quota or rate limit |
| `Cursor could not use this model. Load the available models in settings.` | Model ID not available to the key |
| `Cursor timed out after 10 minutes. No changes applied.` | Request exceeded the timeout |
| `Changes are staged locally. Check Git hooks, signing and identity before retrying the commit.` | `git commit` failed after staging |
| `Git could not publish to the remote. Check your Git credentials, connection and branch permissions. Your commit is local.` | Push or `ls-remote` failed |
| `The branch or staged changes differ from the review. Inspect your working tree in Git.` | Something changed between review and commit |

Errors from Cursor never include request bodies, headers or authentication details.
