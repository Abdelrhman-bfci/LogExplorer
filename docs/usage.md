# Using Flowline

The README has the full feature list. This page walks through the tasks in the order most people hit them, with the details that are easy to miss.

## 1. Open a log

1. Start the app. The first screen is synthetic sample data, marked **Sample** next to the file name in the top bar.
2. Choose **Open logs** (`Ctrl/Cmd O`) and select one or more log files. Several files are parsed together, so a request that moves between workers can still be followed.
3. The file name in the top bar opens a panel with the loaded file names, the number of thread flows, traces, spans, unlinked exceptions and unlinked settings, plus **Show sample data** and **Recent logs**.

Parsing happens on open, and the app keeps a byte offset index so it can read a single request back from disk later. If the file changes after it was indexed, reopen it: the app does not watch the file.

## 2. Find the request

The left rail lists flows. Each row shows the message code, request UID (or async UID), state badge, duration and thread.

- **Search** accepts any word: thread, UID, message code, service, status code or message, client URL, exception ID, sender, receiver. Words are combined with AND.
- **State filter**: All, Success, Error, Partial. A flow is Partial when a request or response is missing.
- **Sort**: newest, oldest, longest or shortest duration.
- **Bookmark** keeps a flow pinned in the current session; the bookmark filter shows only those.
- The list pages at 50 flows. `↑` and `↓` move the selection, `/` focuses search.

When nothing is recognized the rail says **No recognized events** and suggests what to look for: JBoss or MCC messages with a request or async UID. See [log-formats.md](log-formats.md) when that happens.

## 3. Read the flow

Selecting a flow opens the detail pane:

- **Overview** shows code, UIDs, status, timestamps and the total duration.
- **Graph** is the observed caller and service tree. Selecting a service lists the call evidence, issues and messages for it. Expand it for large flows.
- **Timeline** shows call intervals and marks the longest measured downstream call.
- **Flow details** follows the recorded classes on the request's thread: steps, decisions and tasks with their input, output, configuration and log lines.
- **Tabs** below the graph:
  - **Events**: inbound and downstream messages with sender, receiver, status and duration.
  - **Configuration**: settings observed on this request, searchable by name, value, component, endpoint, file or line.
  - **Integrations**: the downstream calls with their URLs, status and completeness.
  - **Issues**: exceptions and failed responses, each linking to its original line.
  - **UID links**: explicit request and async pairs across the loaded files.
  - **Records**: only when the flow came from the Trace ID or Span ID grouping. It lists the tagged log records with their logger, span ID and source line.

Every source reference opens the original line. **Raw log** shows the whole request on its thread, in file order, including diagnostics and stack traces that were not linked to the request.

## 4. Compare latency

**Dashboard** in the top bar switches the main pane from the flow list to request performance.

- Only inbound calls count: the ones the log records with caller `Client` or `MCC`. Downstream calls stay in each flow's graph and Integrations tab.
- Latency is the time from the first request message to the last response message with the same request UID in that flow. A request without a usable interval is counted as a missing timing, not as a zero.
- The four cards show measured requests, average latency (with the median), P95 latency (with the peak) and non-200 responses. P95 is the nearest-rank 95th percentile. The non-200 share only uses requests that logged a business status.
- **Latency over time** buckets the measured requests into aligned intervals. Hover or focus a point for the interval, sample count, average and P95; select it to list that interval's requests slowest first and jump into one.
- **Slowest requests** ranks codes by average, P95 or peak. The sample count turns amber below three measurements, because an average over one or two calls is not a trend.
- **Request breakdown** is the sortable table: measured, average, median, P95, peak and non-200 per code, with a status bar and a **Non-200 only** filter. Selecting a code returns to the flow list with that code as the search.

`Esc`, **Back to flows** or the Dashboard button again all return to the flow list.

## 5. Follow a trace

When any loaded file contains a valid trace ID, a grouping switch appears above the search box: **Thread**, **Trace ID**, **Span ID**.

- **Thread** is the default grouping and keeps the request and UID boundaries per worker.
- **Trace ID** collects every record with that trace across all loaded files and workers. The Spans diagram shows each span as a bar from its first to its last logged record; a span with one record has no measured duration. A bent arrow marks a span whose parent is in the trace.
- **Span ID** isolates one span. Use the trace ID or parent link to move back up.

Moving between the three views keeps the trace you were looking at. The dashboard counts each inbound request once, whichever view is selected.

## 6. Read a payload

Payloads open in the inspector, either inline or from a separate record that was matched to the request. **Formatted** re-indents JSON or XML, **Raw** shows the source text. JSON formatting keeps numeric spelling and duplicate keys; XML with a DOCTYPE, or XML that is incomplete, stays raw.

In Raw log, `F11` opens the full-screen viewer with line numbers, wrap, text size and **Format XML** for complete documents. **Copy log** always copies the original source text, never the formatted view.

Payloads can contain personal data and credentials. Review before copying to the clipboard.

## 7. Solve an issue with Cursor (optional)

See [cursor.md](cursor.md). Short version: open a trusted Git checkout, choose the folder and push remote in **Cursor** settings, save an API key, then use **Issues → Solve with Cursor** on an exception or failed response. Flowline shows the evidence and file list, sends them to Cursor, and keeps the proposed patch in review until you apply and commit it yourself.

## Preferences

Saved on this device in the renderer's local storage: theme, flow sort order, diagram layout, Flow details orientation, log text size, log wrapping and payload wrapping.

Saved in the app's user data folder: recent log selections (`recent-logs.json`) and Cursor settings including the encrypted API key (`cursor-settings.json`). On Windows that folder is `%APPDATA%\flowline-log-explorer`. See [architecture.md](architecture.md).
