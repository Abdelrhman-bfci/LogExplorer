# Troubleshooting

Every message below comes from the code. Match the text you see, then follow the cause.

## The flow list is empty

**`No recognized events`** with the hint to look for JBoss or MCC messages with a request or async UID.

The file loaded but no record matched a header and a business marker. Check, in this order:

1. Does each request line contain `Request Message Business Info:` or `Response Message Business Info:` followed by `Msg Code:`?
2. Does the same line or a nearby line contain `Request UID:` or `Async UID:`?
3. Does the header match one of the shapes in [log-formats.md](log-formats.md)? A JBoss header is `[dd/mm/yy hh:mm:ss:SSS thread]`. A custom appender that writes `2026-12-17 12:00:00,123` without an ISO `T` or a bracket thread will not be recognized.

If the file contains no recognized flows at all, Raw log mode falls back to showing the whole file, so you can still read it.

## Flows appear but times look wrong

Times are shown in your local timezone, but the parser has to interpret the log's own zone. A JBoss header without a zone is read as `EET` (UTC+2); `EEST` and explicit `±hh:mm` offsets are honored. A log written in another zone will show shifted timestamps and the dashboard will bucket requests into the wrong intervals. There is no setting for this; the header has to carry the zone.

## A request has no payload

Payloads are matched to a message by file, thread, request UID, message code, direction and async ID, within a 10 second window. If a body is logged on another thread, more than 10 seconds away, or two bodies could match equally, Flowline leaves the payload unavailable rather than guessing. Open Raw log for the request to read the body in place.

XML with a DOCTYPE is never reformatted, and an incomplete document stays raw. That is intentional.

## `A log file is missing, unreadable or has changed. Use Open logs to select the files again.`

The file was indexed when you opened it, then moved, renamed, locked or modified. Flowline reads payloads and source lines from disk on demand, so it needs the file to stay put. Reopen the selection. If the file is still there, check that it is readable by your user account and that it is not on a disconnected network drive.

## History problems

| Message | Cause |
| --- | --- |
| `This entry is no longer in history. Choose Open logs to select the files again.` | The entry was removed, or history was cleared, while it was still shown |
| `Could not read recent logs on this device.` | `recent-logs.json` is unreadable for a reason other than being absent or malformed (permissions, disk error) |
| `Could not save log history. Check the app data folder permissions.` | The atomic write to `recent-logs.json` failed. The log session itself is unaffected |

History holds at most 20 selections. Clearing it never deletes log files, and it never touches the current session.

The file lives in the app data folder: `%APPDATA%\flowline-log-explorer\recent-logs.json` on Windows, `~/.config/flowline-log-explorer/recent-logs.json` on Linux.

## The dashboard says `No requests measured yet`

Only inbound calls are measured: calls the log records with caller `Client` or `MCC`. A flow with only downstream calls, or one whose response is missing, produces no measurement. Check that the log contains both the request and the response for the same request UID, and that the request was logged as inbound.

If the panel says `No timestamps`, the requests were found but their start times are not in the log, so they cannot be bucketed over time.

## Windows shows a warning when I start Flowline.exe

The published build is not code signed, so SmartScreen shows an unrecognized app warning. Choose **More info**, then **Run anyway**. That warning is about the app's reputation, not a malware detection; if Windows Defender reports a specific threat instead, do not run the file and check where it came from.

To confirm the download, compare its SHA-256 with the one in the release notes:

```powershell
Get-FileHash .\Flowline-win32-x64.zip -Algorithm SHA256
```

## The Cursor panel fails on a Windows build made on Linux

Symptom: listing models or solving fails with `Cursor could not complete the request. Check your connection, API key and model access.` while the same key works elsewhere.

Cause: the package contains Linux platform binaries for the Cursor SDK. Check:

```powershell
dir "resources\app.asar.unpacked\node_modules\@cursor\sdk-win32-x64\bin"
```

You should see `cursorsandbox.exe` and `rg.exe`. If the folder is missing, or `node_modules\@cursor` only contains `sdk-linux-x64`, the build was made without swapping the platform package. Rebuild as described in [building.md](building.md).

The app itself still starts in that state; only the Cursor feature is broken.

## Electron does not start

- `Missing X server or $DISPLAY`: the app needs a display. On a headless machine use `xvfb-run -a npm start`.
- `The SUID sandbox helper binary was found, but is not configured correctly` or a sandbox error in a container: run with `--no-sandbox`, or set `ELECTRON_DISABLE_SANDBOX=1`.
- The app opens but shows only the sample data: that is the expected first screen. Choose **Open logs**.

## A very large log is slow to open

The whole file is streamed once to build the record index, and the index is held in memory. Very large files (hundreds of MB) will take time to open and use memory for the index. Payload bodies and source lines are read from disk only when you open them, so memory does not grow with the number of payloads.

## Two files with the same name

Selecting `gateway.log` from two folders shows them as `gateway.log` and `gateway.log (2)` so source links stay distinct.

## Accented characters are broken in message text

Files are decoded as UTF-8. A log written in another encoding (for example Latin-1) loads with replacement characters instead of failing. Re-encode the file as UTF-8 before opening it if the text matters.

## Git errors in the Cursor panel

See the table at the end of [cursor.md](cursor.md). The common ones are a missing Git identity, a dirty working tree, a detached HEAD and a branch name that already exists.
