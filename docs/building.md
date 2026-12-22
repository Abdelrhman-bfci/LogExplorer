# Building Flowline

## Run from source

Node.js 22.13.0 or later with npm, then from the project root:

```sh
npm ci
npm start
```

`npm ci` installs the runtime dependencies (CodeMirror, Lucide, Inter, the Cursor SDK) and Electron 45.8.2. Electron's own binary downloads on first launch if npm did not fetch it.

The app needs a display. On a headless Linux machine run it under `xvfb-run -a npm start`, and pass `--no-sandbox` if the container has no usable sandbox.

## Build the Windows x64 app on Windows

Open **Command Prompt** in the folder with `package.json` and run:

```cmd
npm ci
npx --yes @electron/packager@20.3.1 . Flowline --platform=win32 --arch=x64 --out=dist-electron --overwrite --asar.unpackDir="**/sdk-win32-x64" --ignore="[.]log$|^/[.]temp|^/[.]env|[.]test[.]js$|^/smoke-(fixes|history)[.]js$"
```

The first run downloads the Windows Electron runtime. The result is `dist-electron\Flowline-win32-x64`, an unpacked folder with `Flowline.exe` and its runtime beside it. Zip the whole folder to share it; the exe alone will not start.

`npm ci` on Windows installs `@cursor/sdk-win32-x64` automatically because that package declares `os: win32`, and the `--asar.unpackDir` flag keeps its binaries outside the asar archive so they can be spawned.

## Cross-build from Linux or macOS

A plain cross-build is not enough. `npm ci` on Linux installs `@cursor/sdk-linux-x64` only, so the packaged app would contain Linux `cursorsandbox`, `rg` and tree-sitter bindings, and the Cursor feature would fail on Windows. Swap the platform package before packaging:

```sh
npm ci
npm pack @cursor/sdk-win32-x64@1.6.1 --pack-destination /tmp
mkdir -p node_modules/@cursor/sdk-win32-x64
tar -xzf /tmp/cursor-sdk-win32-x64-1.6.1.tgz -C node_modules/@cursor/sdk-win32-x64 --strip-components=1
rm -rf node_modules/@cursor/sdk-linux-x64
npx --yes @electron/packager@20.3.1 . Flowline --platform=win32 --arch=x64 --out=dist-electron --overwrite --asar.unpackDir="**/sdk-win32-x64" --ignore="[.]log$|^/[.]temp|^/[.]env|[.]test[.]js$|^/smoke-(fixes|history)[.]js$"
```

No Wine is needed: there is no installer target, only the unpacked folder.

`npm pack` is used instead of `npm install` because npm refuses a package whose `os` field does not match the host, and it would rewrite `package-lock.json`.

## What the packager does

- Copies the project, excluding anything matched by `--ignore`. That is why `.log` files are excluded: the repository contains a 33 MB gateway log used for manual testing.
- Prunes `devDependencies` (Electron itself is not shipped inside the app; the packager supplies the runtime), and rewrites the packaged `package.json` without `devDependencies`, `scripts` and `private`.
- Packs the app into `resources/app.asar` and extracts `node_modules/@cursor/sdk-win32-x64` into `resources/app.asar.unpacked` so the executables stay real files.
- Produces an unsigned build. The icon and internal name are the default Electron ones unless you add a Windows signing and icon step.

## Verify a build

These are the checks used for the release on this repository, and they catch the two failures that matter: a Linux binary inside a Windows package, and an app that does not match the commit.

```sh
# 1. Real Windows executable
file dist-electron/Flowline-win32-x64/Flowline.exe          # PE32+ executable (GUI) x86-64

# 2. Windows Cursor binaries, not Linux ones
file dist-electron/Flowline-win32-x64/resources/app.asar.unpacked/node_modules/@cursor/sdk-win32-x64/bin/*

# 3. App sources inside the asar match the commit exactly
npx --yes @electron/asar extract dist-electron/Flowline-win32-x64/resources/app.asar /tmp/asar
for f in *.js *.html *.css *.json README.md; do
  cmp -s "/tmp/asar/$f" "./$f" || echo "differs: $f"
done
```

`package.json` is expected to differ, because of pruning. Nothing else should.

```sh
# 4. The tree itself passes its tests and boots
npm test
xvfb-run -a npx electron . --smoke-test --no-sandbox   # "Smoke test passed"

# 5. Archive the folder and record the hash
cd dist-electron && zip -r -q -9 Flowline-win32-x64.zip Flowline-win32-x64
sha256sum Flowline-win32-x64.zip
```

After uploading, download the asset again and compare the hash. A GitHub asset can be replaced, and the local file is not proof that the upload completed intact.

## Releases

The Windows build for `main` is attached to the draft release `Flowline 1.0.0 for Windows x64` (tag `v1.0.0-win`) on this repository. Draft releases are visible only to accounts with push access, so a signed-out visitor will not see the asset. Publishing the draft makes it public to anyone with the link.

To replace the artifact:

```sh
gh release upload v1.0.0-win dist-electron/Flowline-win32-x64.zip --repo <owner>/<repo> --clobber
gh release edit v1.0.0-win --repo <owner>/<repo> --notes-file release-notes.md
```

An optional GitHub Actions workflow that builds the zip on `windows-latest` and attaches it to a release is proposed in pull request #2 (`build/windows-exe`). Until that is merged, builds are made locally.

## Reference build

Built from `main` at `4fa3cd2` (Add OpenTelemetry trace and span views to Flowline):

- `Flowline-win32-x64.zip`, 173,109,542 bytes, 95 files, 426 MB unpacked.
- SHA-256 `ec754d77e22c20944eb67368c1f4964cc4b885a47f2e0d12a81574b02d267cf0`.
- 91 of 91 Node tests pass, the Electron smoke test passes, and every app source file in `resources/app.asar` is byte-identical to the commit.
