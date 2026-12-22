# Log formats Flowline recognizes

This is the reference for `parser.js`, `telemetry.js` and `payloads.js`. If Flowline shows **No recognized events**, the cause is almost always a header shape or a missing request UID from this page.

Files are read as text, line by line, streamed in chunks. `\n`, `\r\n` and lone `\r` are all accepted. The original byte offset of every line is kept so the app can re-read one request from disk.

## Record headers

A new record starts at a line that matches one of these. Anything else is attached to the record above it, or dropped if it matches nothing.

| Shape | Example |
| --- | --- |
| JBoss | `[17/12/26 12:00:00:123 gateway-1] INFO [Payment] com.acme.Handler doWork - Request Message Business Info: ...` |
| MCC | `17-Dec-2026 12:00:00.123 INFO [gateway-1] M12345678 ...` |
| ISO 8601 | `2026-12-17T12:00:00.100Z INFO [gateway-1] message` |
| logfmt | `time=2026-12-17T12:00:00.100Z level=INFO thread=gateway-1 msg="..."` |
| plain | `INFO [gateway-1] message` |
| JSON | a single-line object with `timestamp`, `@timestamp`, `time`, `timeUnixNano`, `level`, `severityText`, `logger`, `message`, `msg` or `body` |

Notes that matter in practice:

- The JBoss date is read as `dd/mm/yy[yy]` with a `hh:mm:ss[:.]SSS` time. If no zone is in the header, the parser assumes `EET` (UTC+2); `EEST` is UTC+3, and an explicit `±hh:mm` is honored. A log written in another zone will show shifted times and shifted dashboard buckets.
- MCC months are three-letter English names.
- A plain `INFO [thread]` line is only treated as a new record once a trace context or an earlier plain record established that this file uses that shape, so ordinary continuation text does not open a record.
- In JSON records the parser reads `timestamp`, `@timestamp`, `time`, `timeUnixNano`, `level`, `severityText`, `severity`, `logger`, `loggerName`, `log.logger`, `message`, `msg`, `body`, `thread`, `threadName`, `thread.name`, and the trace fields from `attributes`, `mdc` and the top level. A JSON line that looks like a payload after a business marker stays inside that request instead of starting a new record.
- A logger class name is taken from the line and shown in Events and Records. It is display metadata, not a correlation key.

## Requests and responses

Two things are needed for a flow to exist: a business message marker and a request or async UID.

**Business marker**

```
(Request|Response) Message Business Info: ... Msg Code: <code>
```

The code must be 1 to 96 characters of `[\w.-]`. A code ending in `Rq` is a request, `Rs` a response.

**Direction and peer**

```
Message received by <peer>
Message sent by <peer>
Message sent to <peer>
Message received from <peer>
```

`sent by` and `received by` are recorded with caller `Client` (the message came in); `sent to` and `received from` with caller `Gateway` (a downstream call). A `gateway` peer is labeled `Gateway`. A wallet, wallet connector or webservice/client connector peer gets the `(Source of Fund)` suffix. When no direction line precedes the marker, the message is recorded as caller `Client` with service `Unknown`.

**IDs**

`Request UID: <value>` and `Async UID: <value>`. A value is kept only if it is 1 to 96 characters of `[\w-]` and is not `null`, `undefined`, `n/a`, `none` or `-`. IDs are lowercased. The same rule applies to `MsgCode`, `RqUID` and `AsyncRqUID` found inside XML payloads.

**Status**

`Status code: (200) some text` on the message line becomes the business status and its description. A non-200 status or a linked exception marks the flow as an error.

## XML and JSON payloads

A payload starts at the first `<` element or JSON `{`/`[` on a line, and ends at the matching closing element or balanced brace. Continuation lines are captured until then.

- XML: captured until the root element closes, or a single self-closing element. A DOCTYPE payload is never reformatted.
- JSON: captured with string and escape awareness, so braces inside strings do not end it early.
- A JSON payload is only started when the text before it mentions request, response, payload, body, message, JSON or UID, or when it is an obvious continuation of an XML body. This avoids swallowing ordinary log text.
- MCC XML bodies additionally yield `MsgCode`, `RqUID`, `AsyncRqUID`, `Sender`, `Receiver` and `StatusCode`, which fill any of those fields the business line did not provide.
- A body logged as its own record is attached to a message only when the file, thread and request UID match, the timestamps are within 10 seconds, and any message code, direction and async ID that both sides have agree. If two bodies could match, the SOAP envelope wins; if the match is ambiguous, no payload is attached.
- Bodies stay in memory and are fetched only when you open one. They are not part of flow search.

## Trace and span IDs

Only explicit logging context counts. Flowline never searches a payload or a stack frame for something that looks like an ID.

- Field names accepted, case-insensitive, with `.`, `_`, `-` or a space as separator, and an optional `otel.` prefix: `trace_id`, `span_id`, `parent_span_id`, `traceparent`.
- A trace ID must be exactly 32 hex digits and a span ID exactly 16. All-zero IDs are ignored.
- A version `00` `traceparent` (`00-<32 hex>-<16 hex>-<2 hex>`) supplies the trace ID and the upstream parent span. It does not supply the local span ID, so a record needs its own span ID to appear as a span.
- A trace ID found in an MDC line or a standalone `trace_id=...` line applies to the record above it when that record has no trace of its own.
- The grouping switch appears when at least one record in the session has a trace ID.

## Configuration and context

Configuration is only collected from named settings, never from bare numbers:

- Connector timeouts (`CONN_TIMEOUT`, `READ_TIMEOUT`), retry policy (`maxRetrials`), amount validation (`fixedMinAmount`, `fixedMaxAmount`, variable amounts), fee tiers (`lower`, `upper`, `fixed`, `percentage`, `minimumAmount`, `maximumAmount`), velocity control (`limit`), bill type and account type IDs, second advise IDs, and feature flags (`Enable Channel Configuration`, `enableCorpValidation`, `corporateTypeRequiresValidation`, `isAsync`, `isWebService`, `EnableGWPK`).
- A heading that contains `config` or a `...Config` name followed by `[` or `{` opens a flat map or list; pairs on following lines of the same record continue it until the closing bracket.
- `Url from properties` lines are resolved into the logged `fileUrl`, `dbUrl` and `resolved` values.
- Field names that look like credentials (`password`, `secret`, `token`, `api key`, `private key`, `auth`, `cookie`, `pin`) are skipped. Names that look like personal or transaction data (`account`, `card`, `phone`, `email`, `uid`, `cif`, `customer`, `billAmount`, `transactionValue`) are not indexed as configuration names.
- A setting is attached to the request in scope when there is one. Without an explicit ID the parser uses the active request on that thread only if it started within the last 60 seconds; otherwise the setting is counted as unlinked.

**Observed context** is a separate group for BTC, account type, bank SOF code, channel code and velocity account, bill type and channel fields. It is shown apart from configuration because it describes the transaction, not the settings.

## Outbound URLs

`Message sent to <peer> URL: <url>` records the client URL for the next request on that thread, within 10 seconds and only when the peer matches the service. The stored URL keeps scheme, host and path; credentials, query string and fragment are dropped. The URL is displayed as text and never requested.

## Exceptions and issues

- A line matching `<Something>Exception|Error|Fault`, optionally prefixed by `Caused by:` or `Suppressed:`, is recorded as a cause. Up to 10 causes per record.
- `Exception UID: <id>` becomes the issue ID, and `HTTP error code: <nnn>` / `HTTP status: <nnn>` the HTTP status.
- A stack frame `at ... (File.java:123)` supplies the source site.
- An exception is attached to the current request when the record carries an explicit ID or message, or when a request was active on that thread within the last 60 seconds. Anything else is counted as an unlinked exception, visible in the file panel.

## What is not parsed

- Binary or compressed logs.
- Multi-line JSON where the object does not start on the record line.
- Logs whose request identifier is only inside a payload and never in a header line, unless the XML body supplies `RqUID` with a recognized `MsgCode`.
- Traces that carry only `traceparent` without a local span ID. The trace view will show the records, but they have no span duration.
- Anything that requires following an include, a rotated file or a database.

## Windows, newlines and encodings

Files are decoded as UTF-8. Invalid byte sequences become replacement characters rather than failing the load, so a Latin-1 log will load with broken accents in message text. A file that cannot be opened at all returns the "missing, unreadable or has changed" message described in [troubleshooting.md](troubleshooting.md).
