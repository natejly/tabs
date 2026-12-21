## P118 Resource monitor and OpenTelemetry export

Rows built: settings-misc-44 (resource monitor), settings-misc-45 (OpenTelemetry export). Rows left out: none.

### What it does (Settings > Advanced, Dev mode)
- Resource monitor: footprint split into server and agents, desktop app, monitor overhead and total (CPU, memory, processes, disk I/O); host state (power source, Low Power Mode via `pmset`, idle or locked, thermal state, CPU speed limit) from a new `desktop:hostSignals` IPC; timeline; live process tree by category; file I/O per operation (blob.write, audit.append, db.backup); collection health with Retry monitor.
- OpenTelemetry export: traces, metrics and logs endpoints with Test buttons, shows what the running server uses and the last send, applied on restart; environment variables (TABS_OTLP_*, OTEL_EXPORTER_OTLP_*) win and supply headers or protobuf. Metrics are the monitor's readings, logs are server errors, traces are audit events as zero-length spans.

### Settings added
`telemetry.tracesUrl`, `telemetry.metricsUrl`, `telemetry.logsUrl` (default empty = off; http(s) URL validated). Nine registry rows; registry count test now 308.

### QA later
- Look at the five new sections in light, dark and Liquid Glass.
- Run a real OTLP collector, set the endpoints, Test, restart the server, confirm metrics/logs/spans arrive; try OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf.
- Check `hostSignals` on a real Mac (compiled, never run). macOS disk I/O counts the server's own block ops only.
- Baseline failures not from this PR: PrDetail.tsx has unbalanced JSX on origin/build (blocks the web typecheck), and settingsFreeze, settingsNames, settingsPages and the devices.server marker tests fail on origin/build.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
