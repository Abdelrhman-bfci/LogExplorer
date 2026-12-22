# Flowline documentation

Flowline is an Electron desktop app for reading EJB gateway and integration logs on your own machine. It groups log lines into request flows, draws the service graph and timeline for each flow, extracts configuration and issues, compares inbound request latency on a dashboard, and can follow OpenTelemetry traces across workers. An optional Cursor integration proposes a code fix for a selected issue.

Nothing is uploaded unless you run a Cursor request. Log files, payloads and configuration values stay in memory, and the renderer has no network access.

## Where to start

| Document | What it covers |
| --- | --- |
| [../README.md](../README.md) | Install, run, and every feature in the app |
| [usage.md](usage.md) | A walkthrough of the main tasks, from opening a log to solving an issue |
| [log-formats.md](log-formats.md) | Exactly which log shapes are recognized, and how requests, payloads, configuration and trace IDs are matched |
| [architecture.md](architecture.md) | Process boundaries, module map, data flow and the files the app writes |
| [cursor.md](cursor.md) | The Cursor integration: requirements, what leaves the machine, limits and Git safety |
| [building.md](building.md) | Running from source, building the Windows app, and verifying the artifact |
| [troubleshooting.md](troubleshooting.md) | Error messages you can hit and what causes them |

## Requirements at a glance

- Windows 10 or later for the packaged app, or Node.js 22.13.0 or later with npm to run from source.
- Git on `PATH` only if you use the Cursor integration.
- A Cursor API key only if you use the Cursor integration.
