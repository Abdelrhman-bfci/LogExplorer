# Flowline Log Explorer

Flowline is an offline Electron viewer for EJB gateway and integration logs. It groups messages by thread, UID and incoming request, and links the service graph, timing information, configuration and event payloads.

## Run from source

Install Node.js 22.12.0 or later with npm, then run these commands from the project root.

```sh
npm ci
npm start
```

Electron may download its binary on first launch. The first view uses synthetic data marked **Sample**. Choose **Open logs** to replace it with one or more local JBoss or MCC logs. Select the file name in the top bar for the file list, unlinked counts or a return to sample data.

## Build for Windows x64

With Node.js 22.12.0 or later and npm installed, open **Command Prompt** in the folder containing `package.json` and run both commands.

```cmd
npm ci
npx --yes @electron/packager@20.3.1 . Flowline --platform=win32 --arch=x64 --out=dist-electron --overwrite --ignore="[.]log$"
```

The first build downloads Electron for Windows. The command excludes `.log` files and replaces any previous build in `dist-electron\Flowline-win32-x64`.

To launch the packaged app from the project root, run the following command.

```cmd
dist-electron\Flowline-win32-x64\Flowline.exe
```

To share the app, zip the entire `Flowline-win32-x64` folder. Extract it on the destination PC and double-click `Flowline.exe`. The executable needs the runtime files beside it.

## Investigate a flow

- Search by thread, UID, message code, service, status code or message, client URL, exception ID, sender or receiver. Combine words to narrow results. Filter by state, sort by duration or bookmark flows for the current session.
- Turn on **Raw log** beside the UID copy button to see the selected request's original lines on its thread. Source line numbers skip over other workers. Select another flow to load its log, or choose **Request** to jump to the first request message. Search and **Copy log** apply to the displayed request and source. If the request occurs in multiple files, use the source selector to switch between them. Turn the switch off to return to your previous tab.
- Select a service on the graph for call evidence, linked issues and messages. Expand the diagram for large flows. The timeline shows call intervals and identifies the longest measured downstream call.
- Select an issue card or **View in log** to highlight the error or exception at its original line within the request. If multiple files contain the issue, choose a specific source link. Use the arrows to move between issues, select the red line label to find the highlight again, or choose **Back to Issues** to return to the current card. **Inspect response** still opens the payload.
- Select an Events row to inspect a message. Internal requests show the receiver code, client URL, and the paired response's status code and message. Open the row or select the service to see the full endpoint and copy it. Switch between request and response records for that request UID. Expand **Event details** for both UIDs, party codes, thread and source lines.
- Use **Formatted** or **Raw**, wrap long lines, search within the body, or copy the current view. JSON formatting preserves numeric spelling and duplicate keys. Invalid documents and XML containing a DOCTYPE fall back to raw text.
- Search **Configuration** by setting, value or component. Expand a row to check its description, endpoint, source and link confidence. **UID links** shows explicit request and async pairs across loaded files.

| Shortcut | Action |
| --- | --- |
| `⌘/Ctrl O` | Open logs |
| `/` | Focus flow search |
| `↑` / `↓` | Select the previous or next flow outside a text field |
| `⌘/Ctrl F` | Find text inside an open payload or raw log |
| `Enter` / `Shift Enter` | Next or previous search result |
| `Esc` | Close search or the active inspector |

## Interpretation and privacy

- Flowline resolves request and async IDs within each logged thread. Each new inbound Client or MCC request starts a separate flow even when the worker and UID are reused. Calls on a different worker stay separate. UID links show the message code, start time and thread for each matching invocation. Each call uses the first request and last response for timing. Times are displayed in the computer's local timezone.
- Arrows represent observed caller and service pairs. The branches are ordered by first observation. They do not establish causality or concurrency. The Source of Fund alias is used for Wallet and Wallet Connector-style peers only.
- A status is the logged business StatusCode, which may differ from an HTTP status. A non-200 response or a linked exception flags an error. Missing requests, responses or statuses leave a call partial. A complete trace can still omit failures.
- Payloads can be inline, multiline or in separate records. For separate records, Flowline requires the same file, thread and request UID within 10 seconds, checks available message codes, directions and async IDs, and prefers the SOAP envelope over a duplicate unwrapped body. Conflicting matches are left unavailable. Only recognized log structures are supported.
- A FraudEngine JSON request without IDs can appear separately as inferred from a recent active request on its thread. It does not create a confirmed integration. Responses on another worker without a correlation ID are left unpaired.
- Configuration recognizes simple scalar settings on config or configuration lines and selected BTC, account type, bank SOF, channel and velocity fields. Explicit IDs take priority. Same-thread inferences use an active request within 60 seconds. A subsequent call only shows sequence. Unrecognized or unlinked settings remain unknown.
- A logged outbound URL is matched to the next request on that thread within 10 seconds if the service matches. Summaries omit URL credentials, query strings and fragments. The client URL is displayed as text and never contacted. Missing statuses and descriptions remain unknown.
- Raw log mode includes same-thread records from the first through the last linked record, including envelopes, diagnostics, blank lines and stack traces. When the incoming request has no recorded response, its log continues until the next recognized invocation on that thread or the end of the file. Without a thread ID, only explicitly linked records appear. When no flows are recognized in any file, the viewer displays the full source instead.
- The viewer reads the selected ranges on demand. Reopen a changed file to refresh the index. **Copy log** preserves the source text, including any sensitive values.
- Payloads stay in memory and are retrieved on demand. They are excluded from flow search. Sensitive-looking configuration names are skipped, but payloads can contain unredacted personal data and credentials. Review content before copying to the system clipboard.

## Checks

```sh
npm test
npm run smoke
```

The Node tests cover parsing, thread and request boundaries, original source lines, message matching and JSON formatting. The Electron smoke test exercises the sample session, graph, inspector, XML and JSON views, payload search, timing, filters and detail tabs.
