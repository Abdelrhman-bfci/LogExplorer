# Flowline Log Explorer

Flowline is an Electron viewer for EJB gateway and integration logs. Log exploration runs offline. An optional Cursor integration can propose code changes for a selected issue. It groups messages by thread, UID and incoming request, and links the service graph, timing information, configuration and event payloads.

## Run from source

Install Node.js 22.13.0 or later with npm, then run these commands from the project root.

```sh
npm ci
npm start
```

Electron may download its binary on first launch. The first view uses synthetic data marked **Sample**. Choose **Open logs** to replace it with one or more local JBoss or MCC logs. Select the file name in the top bar for the file list, unlinked counts or a return to sample data.

## Build for Windows x64

With Node.js 22.13.0 or later and npm installed, open **Command Prompt** in the folder containing `package.json` and run both commands.

```cmd
npm ci
npx --yes @electron/packager@20.3.1 . Flowline --platform=win32 --arch=x64 --out=dist-electron --overwrite --asar.unpackDir="**/sdk-win32-x64" --ignore="[.]log$|^/[.]temp|^/[.]env|[.]test[.]js$|^/smoke-(fixes|history)[.]js$"
```

The first build downloads Electron for Windows. The command excludes `.log` files and replaces any previous build in `dist-electron\Flowline-win32-x64`.

To launch the packaged app from the project root, run the following command.

```cmd
dist-electron\Flowline-win32-x64\Flowline.exe
```

To share the app, zip the entire `Flowline-win32-x64` folder. Extract it on the destination PC and double-click `Flowline.exe`. The executable needs the runtime files beside it.

## Recent logs and local preferences

- Open **History** in the top bar to search the last 20 selections by file or folder. Files opened together stay in one entry. Click an entry to read the latest files from disk. Reopening a selection moves it to the top.
- Turn on **Reopen last logs on startup** in History if you want Flowline to reopen the most recent selection automatically. This is off by default. If a file has moved, use **Open logs** to select it again.
- Use the **×** beside a selection to remove it, or **Clear history** to remove every entry. Both actions leave the original files and current session intact. History stores local file paths, opening times and entry IDs in `recent-logs.json` inside the app’s user data folder. Log content and payloads are excluded.
- Flowline remembers your theme, sort order, diagram view, Flow details orientation and line wrapping on this device. Repository, remote, model and API key preferences are saved separately in `cursor-settings.json`. Clearing log history preserves these preferences.

## Investigate a flow

- Search by thread, UID, message code, service, status code or message, client URL, exception ID, sender or receiver. Combine words to narrow results. Filter by state, sort by duration or bookmark flows for the current session.
- Turn on **Raw log** beside the UID copy button to see the selected request's original lines on its thread. Source line numbers skip over other workers. Select another flow to load its log, or choose **Request** to jump to the first request message. Search and **Copy log** apply to the displayed request and source. If the request occurs in multiple files, use the source selector to switch between them. Turn the switch off to return to your previous tab.
- Select a service on the graph for call evidence, linked issues and messages. Expand the diagram for large flows. The timeline shows call intervals and identifies the longest measured downstream call.
- Select **Flow details** beside **Graph** and **Timeline** to follow the recorded classes on the selected request’s thread. Search by class, method, task or decision. Press Enter or Shift+Enter to move between matches. The first and last step buttons jump to the ends of the sequence.
- Switch between **Horizontal** and **Vertical** without losing your place or search. Horizontal is the default. Use the mouse wheel to scroll along the path or focus a step and use the arrow keys in the direction of the flow. Flowline remembers the layout on this device.
- Choose a step or one of its badges to inspect **Input**, **Output**, **Config** and **Log**. Input includes messages received by the class and output includes messages it sent or returned. Use the dropdown for multiple values. Choose a line number to see its original text, or the previous and next arrows to move between steps.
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

## Compare response times

Select **Dashboard** in the top bar to chart the average response time of the loaded logs. Select **Dashboard** again, **Back to flows** or press `Esc` to return to the flow list.

- A call is timed from its first request message to its last response on the same request UID. A call without a recorded response has no interval, so it is left out of the averages; the panel footer states how many calls and requests were excluded.
- Inbound requests are grouped by the message code the gateway logs, because the log records no path for them. Downstream calls are grouped by the path of the client URL logged before the call. Use **Requests** and **Endpoints** to chart one kind at a time.
- Rows are sorted slowest first. Each row shows its average and the number of measured calls (`n=`). The table below adds the median, the slowest single call and the count of non-200 business statuses. A group averaged over fewer than three calls is marked, because a small sample is not yet a trend.
- Times are shown in milliseconds below one second, in seconds below one minute, and in minutes beyond that.
- Select a row to return to the flow list with that request code or URL path as the search.
- The dashboard summarizes the session that is loaded. Opening another log rebuilds it.

## Solve an issue with Cursor

1. Install Git on PATH and open a trusted project in Git. Check out the base branch you want. Commit or stash local changes, including untracked files. Set your Git author identity and authenticate with your remote if you intend to push.
2. Open **Cursor** in the top bar. Select **Choose folder**, pick your EJB repository, then choose a push remote or **Local commits only**. Confirm the folder, branch and commit shown.
3. Enter a Cursor API key, or set `CURSOR_API_KEY` before starting Flowline. When OS encryption is available, **Remember API key on this device** is on by default. Save once and leave the key field blank to reuse it. Uncheck this option and save to keep the key only for the current session. If encryption is unavailable, keys stay in memory for the session. **Remove key** clears the stored or session key. An environment variable remains available until you remove it outside the app. **Test key & load models** contacts Cursor to list available model IDs. Save your settings.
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
- Arrows represent observed caller and service pairs. The branches are ordered by first observation. They do not establish causality or concurrency. The Source of Fund alias is used for Wallet and Wallet Connector-style peers only.
- Flow details reads the selected source in file order. Consecutive records from one logger share a step, with separate steps for named tasks, decisions and process creation. Later visits to a class appear again. Times are offsets from the first record. Logger names may be abbreviated. Calls and values absent from the log cannot be reconstructed. Use the source selector to inspect another file containing the same request.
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
npm run smoke:fixes
npm run smoke:history
```

The Node tests cover parsing, thread and request boundaries, original source lines, message matching, JSON formatting and response time averages. The Electron smoke test exercises the sample session, graph, inspector, XML and JSON views, payload search, timing, filters, detail tabs and the response time dashboard.

The issue tests require Git. They use synthetic evidence, a simulated Cursor response and disposable local Git repositories, including a local bare remote. They do not call Cursor or push to a hosted remote.

The history smoke test launches Electron twice with a temporary user profile. It verifies reopening a group, updated files, missing files, saved view preferences and clearing history.
