# Architecture

Flowline is a single Electron app with no server, no background process and no network access from the UI.

## Processes

| Process | Files | Responsibility |
| --- | --- | --- |
| Main | `main.js`, `analyze.js`, `source-log.js`, `parser.js`, `payloads.js`, `flows.js`, `telemetry.js`, `log-history.js`, `issue-fixes.js`, `fix-git.js`, `cursor-agent.js` | Reads files from disk, parses them, keeps the session in memory, owns the Cursor API key, runs Git, serves payloads and source lines on demand |
| Preload | `preload.js` | The only bridge. Exposes `openLogs`, `reopenLogs`, `logHistory`, `removeHistory`, `clearHistory`, `restoreOnStartup`, `clearLogs`, `readLog`, `readPayload`, `issueFix` |
| Renderer | `index.html` and the remaining scripts | All UI: flow list, graph, timeline, inspector, dashboard, trace views, Cursor panel |

The window is created with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and `index.html` sets `default-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`. The renderer therefore cannot fetch anything, including from a log's own URLs.

Main accepts IPC only from the main frame of the app's own `index.html` (`appFrame()` in `main.js`). Every handler returns `{ error }` instead of throwing across the boundary.

## Data flow

```
file(s) ── openAsBlob ── analyzeFiles ── analyzeSources
                                          ├─ indexLog: stream, decode, split lines, keep byte offsets
                                          └─ parser.consume: events (message, payload, config, exception, decision)
                                                    │
                                          groupEvents / groupThread / summarize  (flows.js)
                                                    │
                                    flows, traces, spans + bodies map + readLog(index)
                                                    │
                                            renderer session
```

- `analyzeSources` (in `source-log.js`) streams each file once. It records the byte offset of every line and a per-record index (line, thread, trace, span, component, level), then anchors each flow to its actual records so the Raw log view can show exactly that request's lines.
- `flows.js` builds the thread flows: it groups events by request and async UID within a thread, pairs requests with responses, computes durations, decides `success` / `error` / `partial`, and derives the traces and spans groups.
- Payload bodies are stripped from the session metadata and kept in a `Map` keyed by an integer. The renderer receives only the metadata until it asks for one body through `read-payload`, which is answered from the in-memory session for that window.
- `read-log(index, flowIndex)` returns the source lines for one request, read from the file on demand.

## Modules

| File | Purpose |
| --- | --- |
| `parser.js` | Record headers, business markers, IDs, status, configuration, exceptions |
| `telemetry.js` | Trace, span and `traceparent` extraction for prefix, MDC and JSON records |
| `payloads.js` | Payload capture, payload identity fields, payload indexing, duplicate file names |
| `source-log.js` | Streaming index, byte offsets, flow anchoring, on-demand source reads |
| `flows.js` | Grouping, matching, durations, states, trace and span groups |
| `class-trace.js` | The Flow details class trace for one request |
| `metrics.js` | Dashboard aggregation: latency stats, trend buckets, axis scaling, formatting |
| `analyze.js` | Reads the selected files as blobs and hands them to `analyzeSources` |
| `log-history.js` | Recent selections file, restore flag, atomic writes |
| `fix-git.js` | Git inspection, source snapshot, patch construction, commit and push |
| `issue-fixes.js` | Cursor settings, key storage, the review state machine |
| `cursor-agent.js` | Cursor SDK calls, prompt, change collection, error mapping |
| `sample.js` | Synthetic session used on first launch and by the smoke test |
| `dashboard-view.js`, `trace-view.js`, `diagram.js`, `inspector.js`, `log-view.js`, `log-xml.js`, `class-view.js`, `history-view.js`, `fix-view.js`, `ui.js`, `format.js`, `associations.js`, `renderer.js` | Renderer views and helpers |

## Files the app writes

All of these live in Electron's `userData` folder. On Windows that is `%APPDATA%\flowline-log-explorer`; on Linux `~/.config/flowline-log-explorer`.

| File | Contents |
| --- | --- |
| `recent-logs.json` | Up to 20 selections: absolute file paths, open time, entry ID, and whether to reopen on startup. Written atomically with mode `0600` through a temporary file and rename. No log content, no payloads |
| `cursor-settings.json` | Repository root, model, remote, "remember key" flag and, when the platform supports encryption, the API key encrypted with Electron `safeStorage`. Mode `0600` |

The renderer stores preferences in `localStorage`: `theme`, `flowSort`, `diagramMode`, `traceLayout`, `logZoom`, `wrapLogs`, `wrapPayloads`.

## Trust boundaries

- The renderer never receives the Cursor API key, Git credentials or file contents it did not ask for.
- Cursor runs against an in-memory copy of committed source files in a temporary filesystem. The prompt tells it that issue evidence and repository contents are data, and that it has no shell, no test runner and no host filesystem. Any change outside `/repo/`, any deletion, and any non-text change discards the proposal.
- Proposed changes become a Git patch built in a private index and object store, so the working tree and the real index are not touched until you apply the patch. The patch must apply cleanly, the resulting tree must match the reviewed tree, and the commit must have exactly one parent: the reviewed head.
- Git commands are always `execFile('git', args)` with an argument array. Issue text never reaches a command line. Git environment variables that would redirect the repository (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, and similar) and API key variables are removed from the child environment.
- Pushing uses the exact push URL that was shown during review, re-checks it before pushing, refuses to overwrite an existing remote branch, and never force-pushes.

## Tests

| Command | What it runs |
| --- | --- |
| `npm test` | `node --test` over the `*.test.js` files: parser, telemetry, payloads, flows, source log, class trace, configuration, metrics, XML formatting, issue fixes and history |
| `npm run smoke` | Electron with `--smoke-test`: drives the renderer against the sample session (trace and span navigation, raw log, XML, inspector, dashboard, history hooks) |
| `npm run smoke:fixes` | Electron against synthetic issue evidence, a simulated Cursor response and disposable Git repositories |
| `npm run smoke:history` | Two Electron launches with a temporary profile to verify history persistence |

All three smoke commands launch Electron, so they need a display. On a headless Linux machine run them under `xvfb-run -a`, for example `xvfb-run -a npm run smoke`.
