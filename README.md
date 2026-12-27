# Flowline Log Explorer

Flowline is an Electron viewer for EJB gateway and integration logs. Log exploration runs offline. Compare two flows locally, ask Cursor about selected evidence or request a proposed code change for an issue. It groups messages by thread, UID and incoming request, and links the service graph, timing information, configuration and event payloads.

## Run from source

Install Node.js 22.13.0 or later with npm, then run these commands from the project root.

```sh
npm ci
npm start
```

Electron may download its binary on first launch. The first view uses synthetic data marked **Sample**. Choose **Open logs** to replace it with one or more local JBoss or MCC logs. Select the file name in the top bar for the file list, unlinked counts or a return to sample data.

## Build for Windows x64

For a setup EXE, open **Actions → Windows installer → Run workflow** on GitHub and select the branch. The workflow packages the app on Windows, silently installs it, runs the packaged smoke test and checks removal. Download **Flowline-Windows-x64** from the completed run and extract the installer. This manual build leaves GitHub releases unchanged.

With Node.js 22.13.0 or later and npm installed, open **Command Prompt** in the folder containing `package.json` and run both commands.

```cmd
npm ci
npx --yes @electron/packager@20.3.1 . Flowline --platform=win32 --arch=x64 --out=dist-electron --overwrite --asar.unpackDir="**/sdk-win32-x64" --ignore="[.]log$|^/[.]|^/build|[.]test[.]js$|^/smoke-(fixes|history|compare)[.]js$"
```

The first build downloads Electron for Windows. The command excludes `.log` files and replaces any previous build in `dist-electron\Flowline-win32-x64`.

Before sharing a build, run the packaged smoke test in Command Prompt. It loads Cursor and Zod from the app, checks the SDK's virtual filesystem and exercises the sample UI offline. A successful run returns exit code `0`.

```cmd
start "" /wait "dist-electron\Flowline-win32-x64\Flowline.exe" --smoke-test
echo %ERRORLEVEL%
```

To launch the packaged app from the project root, run the following command.

```cmd
dist-electron\Flowline-win32-x64\Flowline.exe
```

To share the app, zip the entire `Flowline-win32-x64` folder. Extract it on the destination PC and double-click `Flowline.exe`. The executable needs the runtime files beside it.

## Recent logs and local preferences

- Open **History** in the top bar to search the last 20 selections by file or folder. Files opened together stay in one entry. Click an entry to read the latest files from disk. Reopening a selection moves it to the top.
- Turn on **Reopen last logs on startup** in History if you want Flowline to reopen the most recent selection automatically. This is off by default. If a file has moved, use **Open logs** to select it again.
- Use the **×** beside a selection to remove it, or **Clear history** to remove every entry. Both actions leave the original files and current session intact. History stores local file paths, opening times and entry IDs in `recent-logs.json` inside the app’s user data folder. Log content and payloads are excluded.
- Flowline remembers your theme, sort order, diagram view, Flow details orientation, log text size and line wrapping on this device. Repository, remote, model and API key preferences are saved separately in `cursor-settings.json`. Clearing log history preserves these preferences.

## Investigate a flow

- The sidebar shows the first request message code when available. For flows without an Async UID it displays the worker name. The detail header keeps the response code and status when a response was logged.
- Search by thread, UID, message code, service, status code or message, client URL, exception ID, sender or receiver. Combine words to narrow results. Filter by state, sort by duration or bookmark flows for the current session.
- Turn on **Raw log** beside the UID copy button to see the selected request's original lines on its thread. Source line numbers skip over other workers. Select another flow to load its log, or choose **Request** to jump to the first request message. Search and **Copy log** apply to the displayed request and source. If the request occurs in multiple files, use the source selector to switch between them. Turn the switch off to return to your previous tab.
- Select a service on the graph for call evidence, linked issues and messages. Expand the diagram for large flows. The timeline shows call intervals and identifies the longest measured downstream call.
- Select **Flow details** beside **Graph** and **Timeline** to follow the recorded classes on the selected request’s thread. Search by class, method, task or decision. Press Enter or Shift+Enter to move between matches. The first and last step buttons jump to the ends of the sequence.
- Switch between **Horizontal** and **Vertical** without losing your place or search. Horizontal is the default. Use the mouse wheel to scroll along the path or focus a step and use the arrow keys in the direction of the flow. Flowline remembers the layout on this device.
- Choose a step or one of its badges to inspect **Input**, **Output**, **Config** and **Log**. Input includes messages received by the class and output includes messages it sent or returned. Use the dropdown for multiple values. Choose a line number to see its original text, or the previous and next arrows to move between steps.
- Select an issue card or **View in log** to highlight the error or exception at its original line within the request. If multiple files contain the issue, choose a specific source link. Use the arrows to move between issues, select the red line label to find the highlight again, or choose **Back to Issues** to return to the current card. **Inspect response** still opens the payload.
- Select an Events row to inspect a message. Internal requests show the receiver code, client URL, and the paired response's status code and message. Open the row or select the service to see the full endpoint and copy it. Switch between request and response records for that request UID. Expand **Event details** for both UIDs, party codes, thread and source lines.
- Use **Formatted** or **Raw**, wrap long lines, search within the body, or copy the current view. JSON formatting preserves numeric spelling and duplicate keys. Invalid documents and XML containing a DOCTYPE fall back to raw text.
- Search **Configuration** by name, value, component, endpoint, file or line number. Combine words to narrow the results. Expand a setting and select its source to highlight the original line on the request’s thread. **Back to Configuration** restores your search and reopens that setting.
- **UID links** shows explicit request and async pairs across loaded files.

| Shortcut | Action |
| --- | --- |
| `⌘/Ctrl O` | Open logs |
| `F11` | Toggle full screen in Raw log |
| `/` | Focus flow search or the dashboard request search |
| `↑` / `↓` | Select the previous or next flow outside a text field |
| `⌘/Ctrl F` | Find text inside an open payload or raw log, or search dashboard request codes |
| `Enter` / `Shift Enter` | Next or previous search result |
| `Esc` | Close search, exit full screen or close the active inspector |

## Compare two flows

1. Open a request and select **Compare** next to the bookmark. It becomes flow A. In the sample, try the first two PaymentAdd flows.
2. Search for flow B by its Async UID, request UID, thread, operation, trace, span or source file. Search terms can be combined. The picker lists matching operations first and shows the original worker, timestamp and source for each result.
3. If the other flow is in a different file, choose **Add logs**. The app re-reads the original files with the new ones and filters candidates to the added sources. Use **All files** to search across the merged session. You can also add logs from the file name menu. **Open logs** replaces the session. The sample stays separate from your files.
4. **Values & logic** is the default. It highlights changed payload values, routes, responses, decisions, settings and missing or reordered calls. The app ignores recognized log timestamps, worker names, correlation IDs and measured timings when classifying differences. Durations remain visible. Choose **All differences** to include these fields and see **B − A** for each call. Swap A and B to reverse the comparison or choose **Change** to replace either side.
5. Turn on **Differences only** to hide unchanged rows. Expand an event to compare formatted XML or JSON, highlight **Changed lines only** or copy either body. The event filter checks source text, so whitespace differences may disappear after formatting.
6. Choose **Original log** to align source lines for the two selected flows. Pick a source on each side if a flow spans files. Amber highlights mark changed values and logic. A plus or minus beside the physical line number shows a step that appears on only one side. Use the arrows to visit changes or expand the view for more space.
7. Select **Format XML** to indent complete XML documents in both logs. Each displayed XML row keeps its original file line number. Incomplete or invalid XML stays readable as logged. **Raw** restores both original views. **Raw log** on a flow card opens its individual viewer.

The original log comparison always ignores recognized timestamps, task IDs, worker names, correlation IDs and measured timings, even when **All differences** is selected on another tab. These details remain visible in the text. A timeout setting or an amount still counts as a value. Unrecognized log formats can show incidental differences. Neither view changes the source files.

Matching uses the operation, route and occurrence in source order, so different IDs can be compared. Event matching also includes the direction. Step numbers show the original position on each side. Unmatched rows show **Only A** or **Only B**. For very long bodies, formatting differences may be compared by line position to limit memory use. File merging never modifies the source logs. The combined selection appears in **History**.

## Ask Cursor about logs

Select **Ask Cursor** on a single flow or inside a comparison. Set up a Cursor API key and model in **Settings**. Chat needs no Git repository. Open **Review context** to edit or clear the summary before sending. Suggested questions only fill the input. Click **Send** or press Ctrl/⌘ + Enter to contact Cursor. Use **Stop** to cancel, **New chat** to clear the current conversation, or ask a follow-up.

The model dropdown is also available next to **Settings** in chat and above the context in **Solve with Cursor**. Opening or refreshing it requests the model list from Cursor without sending logs or source files. Search by name or ID, use the arrow keys and Enter, or enter a custom ID if the catalog is unavailable. Selections made in chat or on the Solve screen are saved immediately on this device for future questions and fixes.

The default summary includes operations, status codes, timings, issue types, Java locations when available and setting names. It omits raw logs, payloads, configuration values, request identifiers, file names and client URLs. Review the text before sharing. Cursor receives your question, the editable summary and up to four previous turns. Cursor usage may be billed. Chat runs with an empty workspace and no tools. It cannot apply a fix. Verify answers against the original logs.

Conversations are separate for each flow and ordered pair. Opening or merging files clears them. The SDK uses a temporary directory for each question that Flowline removes when the request ends. Chat is separate from **Solve with Cursor**, which can use source files you approve.

## Follow OpenTelemetry traces

When a file contains a valid trace ID, a grouping switch appears above the search box. Try **Trace ID** on the sample payment to follow the request from the gateway to the audit worker.

- **Thread** keeps the existing request and UID grouping on each worker. Logs with business calls open here by default.
- **Trace ID** brings together records with the same trace ID across all open files and workers. The **Spans** diagram shows the time between each span’s first and last logged records. A single record gives no execution duration. A bent arrow marks a span whose parent appears in the trace.
- **Span ID** isolates a single span within its trace. Select a bar to open that span, then use its trace ID or parent ID to navigate back. Identical span IDs in different traces stay separate.

Search by ID or worker name, copy an ID from the header, or select a line in **Records** to open **Raw log** at its original location. The trace and span views include tagged records and their continuation lines. Use the source selector for other files and **Thread** for untagged diagnostics on the original worker. The dashboard counts each measured inbound request once, regardless of the selected view.

Flowline reads local text and JSON Lines logs, including JBoss and MCC headers, named fields in ISO timestamped logs and key-value logs, and JSON fields at the top level or in `mdc` or `attributes`. It recognizes [OpenTelemetry log fields](https://opentelemetry.io/docs/specs/otel/compatibility/logging_trace_context/) such as `trace_id` and `span_id`, along with `traceId`, `spanId`, `trace.id`, `span.id` and optional `parent_span_id`. Trace IDs use 32 hexadecimal digits and span IDs use 16. All-zero IDs are ignored. A version 00 [W3C traceparent](https://www.w3.org/TR/trace-context/#parent-id) supplies the trace and upstream parent. The local span needs its own ID.

These example records share a trace across two workers.

```text
2026-12-17T12:00:00.100Z INFO [gateway-1] trace_id=0123456789abcdef0123456789abcdef span_id=1111111111111111 Received payment
2026-12-17T12:00:00.130Z INFO [audit-2] trace_id=0123456789abcdef0123456789abcdef span_id=2222222222222222 parent_span_id=1111111111111111 Saved audit record
```

## Read XML in Raw log

1. Open **Raw log** for a request. Choose the full-screen icon at the right of the toolbar or press `F11`. The viewer keeps every line of the selected request on its thread, including diagnostics and stack traces. Use the wrap button for long lines and the **−** and **+** controls to adjust text size. Select the percentage to reset the size.
2. Choose **Format XML** to indent all complete XML documents in place. To format just one document or fragment, select its XML first. The surrounding log stays visible. Invalid and incomplete XML and documents with a DOCTYPE stay raw.
3. Use the document list and arrows to jump between messages. Click the triangles beside XML elements to fold or expand them. Searching reveals matches in folded sections. A dot in the line-number column marks a continuation of the same source line.
4. **Copy XML** copies the selected formatted document. **Copy log** always copies the original source text in the current view. Both can include sensitive information.
5. Choose **Raw** to restore the original layout. Press `Esc` or select the restore icon to leave full screen. Formatting never changes the file on disk.

## Compare request performance

Open **Dashboard** to compare inbound Client and MCC requests in the loaded logs. The dashboard groups them by request message code. Downstream calls remain available in each flow’s graph, timeline and Integrations tab.

- Latency runs from the first request to the last response with the same request UID in that flow. Requests without a valid interval count as missing timings. They are excluded from latency and status calculations.
- The summary shows the number measured, average, median, P95, peak and non-200 count. P95 is the 95th percentile by nearest rank. The non-200 percentage uses measured requests with a known business status.
- Hover over or focus a point on **Latency over time** for the interval and sample count. Select it to list the interval’s requests from slowest to fastest. Select a request to open that exact flow. Gaps indicate intervals without measurements.
- Rank **Slowest requests** by average, P95 or peak latency. The sample count turns amber for fewer than three measurements.
- Search **Request breakdown** by code, sort by a column or choose **Non-200 only** to show codes with unsuccessful responses. The bars show successful, non-200 and unknown statuses. Select a code in the table or ranking to see its measured flows. Edit or clear the flow search to leave that selection.
- Choose **Back to flows**, select **Dashboard** again or press `Esc` to return to the flow list.

## Solve an issue with Cursor

If an older Windows build reports `Cannot find module 'zod/v4'`, close Flowline and install or extract the complete updated build. When building from source, run `npm ci` and rebuild with the updated package files. Zod must stay in `dependencies` so Electron includes it when pruning the app.

1. Install Git on PATH and open a trusted project in Git. Check out the base branch you want. Commit or stash local changes, including untracked files. Set your Git author identity and authenticate with your remote if you intend to push.
2. Open **Cursor** in the top bar. Select **Choose folder**, pick your EJB repository, then choose a push remote or **Local commits only**. Confirm the folder, branch and commit shown.
3. Enter a Cursor API key, or set `CURSOR_API_KEY` before starting Flowline. When OS encryption is available, **Remember API key on this device** is on by default. Save once and leave the key field blank to reuse it. Uncheck this option and save to keep the key only for the current session. If encryption is unavailable, keys stay in memory for the session. **Remove key** clears the stored or session key. An environment variable remains available until you remove it outside the app. Open the **Model** dropdown to fetch models for this key. Search by display name or ID, then select a result and save your settings.
4. Open **Issues → Solve with Cursor** on an exception or failed response. Check the editable evidence and expand the source file count to exclude files. Filtering alone leaves the selection unchanged. Review the selected files for secrets. Choose a new branch, defaulting to `codex/fix-…`, or explicitly select **Current branch**.
5. Select **Solve with Cursor** in the drawer to start the request. You can cancel it or close the drawer and reopen it from the top bar. If Cursor has insufficient evidence, it can return advice without a patch.
6. Review each file in the diff and edit the commit message. **Discard** leaves your working tree untouched. Approve the diff and select **Apply & commit locally** to switch to the chosen branch and commit the changes. If a Git hook rejects the commit, the changes stay staged for inspection. The app does not automatically run the project tests.
7. Run your project tests locally. Check the commit, destination remote and branch, then use **Push to …** or **Keep local**. Git pushes the reviewed commit with its history and never force-pushes. A rejected push leaves the commit local. You can retry while the panel is available or use Git later.

Flowline keeps one active proposal in memory. Closing the app ends the review session. Local Git commits survive restarts.

### What Cursor can access

The [Cursor SDK](https://cursor.com/docs/api/sdk/typescript) runs with an in-memory copy of the selected committed source files. The remote model can receive the editable issue context and code read from that copy. Only authorize sharing code you have permission to share. API usage can incur charges. The agent has file search, read and edit tools. Flowline gives it no shell, Git access, host filesystem tools or project hooks. Your normal Git configuration and hooks apply to local Git operations.

The initial context includes selected issue metadata and available Java locations from the request thread. It omits raw logs, UIDs, endpoints, configuration values and payload bodies. You can add the status message yourself. Check the final text and source file selection before sending.

Only supported source extensions are included, such as Java, Kotlin, Groovy, JavaScript and TypeScript. Dotfiles, symbolic links, logs, XML, properties, binaries and files over 1 MiB are excluded. The preview supports up to 30,000 eligible files and 64 MiB of code. Proposed changes are limited to 40 source files and a 1 MiB text diff. If the checkout, reviewed commit or push destination changes, verify the repository in Git before retrying.

## Interpretation and privacy

- Flowline resolves request and async IDs within each logged thread. Each new inbound Client or MCC request starts a separate flow even when the worker and UID are reused. Calls on a different worker stay separate. UID links show the message code, start time and thread for each matching invocation. Each call uses the first request and last response for timing. Times are displayed in the computer's local timezone.
- When an Async UID is missing, the active request on that worker in the same file provides context for internal calls. The incoming response or next incoming request ends that context. When a Request UID is also missing, Flowline pairs messages by operation and route within that context. The thread name is available to copy when there is no recorded ID.
- Arrows represent observed caller and service pairs. The branches are ordered by first observation. They do not establish causality or concurrency. The Source of Fund alias is used for Wallet and Wallet Connector-style peers only.
- Flow details reads the selected source in file order. Consecutive records from one logger share a step, with separate steps for named tasks, decisions and process creation. Later visits to a class appear again. Times are offsets from the first record. Logger names may be abbreviated. Calls and values absent from the log cannot be reconstructed. Use the source selector to inspect another file containing the same request.
- A status is the logged business StatusCode, which may differ from an HTTP status. A non-200 response or a linked exception flags an error. Missing requests, responses or statuses leave a call partial. A complete trace can still omit failures.
- A `SEVERE` record needs supporting evidence such as an exception, a stack frame, an HTTP failure or explicit failure wording to count as an issue. Routine status messages and optional image lookups remain visible in **Raw log**. Explicit error and fatal log levels still count as issues.
- Payloads can be inline, multiline or in separate records. For separate records, Flowline requires the same file, thread and request UID within 10 seconds, checks available message codes, directions and async IDs, and prefers the SOAP envelope over a duplicate unwrapped body. Conflicting matches are left unavailable. Only recognized log structures are supported.
- A FraudEngine JSON request without IDs can appear separately as inferred from a recent active request on its thread. It does not create a confirmed integration. Responses on another worker without a correlation ID are left unpaired.
- Configuration recognizes flat key-value lists and multiline maps within a log record, connector timeouts, retry limits, URL resolution, feature flags, amount limits, fee tiers and selected business rules. Logged `null` values can appear as written. **Observed context** groups selected BTC, account type, bank SOF, channel and velocity fields separately. Explicit IDs take priority. Same-thread inferences require an active request within 60 seconds. A subsequent call only shows sequence. Unrecognized or unlinked settings remain unknown.
- A logged outbound URL is matched to the next request on that thread within 10 seconds if the service matches. Summaries omit URL credentials, query strings and fragments. The client URL is displayed as text and never contacted. Missing statuses and descriptions remain unknown.
- Raw log mode includes same-thread records from the first through the last linked record, including envelopes, diagnostics, blank lines and stack traces. When the incoming request has no recorded response, its log continues until the next recognized invocation on that thread or the end of the file. Without a thread ID, only explicitly linked records appear. When no flows are recognized in any file, the viewer displays the full source instead.
- The viewer reads the selected ranges on demand. Reopen a changed file to refresh the index. **Copy log** preserves the source text, including any sensitive values.
- Payloads stay in memory and are retrieved on demand. They are excluded from flow search. Sensitive-looking configuration names are skipped, but payloads can contain unredacted personal data and credentials. Review content before copying to the system clipboard.

## Checks

```sh
npm test
npm run smoke
npm run smoke:fixes
npm run smoke:history
npm run smoke:compare
```

The Node tests cover parsing, thread and request boundaries, original source lines, message matching, JSON formatting and response time averages. The Electron smoke test exercises the sample session, graph, inspector, XML and JSON views, payload search, timing, filters, detail tabs and the response time dashboard.

The issue tests require Git. They use synthetic evidence, a simulated Cursor response and disposable local Git repositories, including a local bare remote. They do not call Cursor or push to a hosted remote.

The history smoke test launches Electron twice with a temporary user profile. It verifies reopening a group, updated files, missing files, saved view preferences and clearing history.

The comparison smoke test uses synthetic files with the same name in separate folders and a simulated Cursor provider. It checks file merging, value and logic filtering, original source highlights, XML and JSON, model selection, follow-ups, cancellation and separation between conversations.
