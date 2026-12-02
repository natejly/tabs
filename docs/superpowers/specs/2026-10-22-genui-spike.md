# genui spike: OpenUI Lang 1.0.1 conformance (task 0)

Run 2026-10-21 against `@openuidev/lang-core` 1.0.1 (exact pin, protocol devDependency, test oracle only, never imported by shipped code). 13 fixtures in `packages/protocol/src/bui/fixtures/*.bui`. **Go: reimplement.**

## Telemetry
`lang-core` 1.0.1 has a `postinstall` (`postinstall.cjs` -> `dist/postinstall.cjs`, deps `ci-info`) that sends pseudonymous install telemetry to PostHog (random install id, salted project hash, Node/OS/package-manager versions). The runtime bundle (`dist/index.mjs`) has no network code. The workspace allowlists build scripts (`pnpm.onlyBuiltDependencies`), so the postinstall never runs here; installs of the oracle must keep it that way (`--ignore-scripts`). This confirms the spec's reason not to ship it.

## Grammar facts (verified against the parser, not inferred)
- One `name = Expression` per line; forward refs work; entry is `root`; resolved refs are inlined into the tree (`props` are named by the component's positional param order); unresolved refs are reported in `meta.unresolved`.
- `$x = literal` declares reactive state; uses become `StateRef`. Ternary `c ? a : b`, `+ - * / == != < > <= >= && ||`, member `a.b`, index `a[0]`, array/object literals (`{key: v}`, bare keys) all parse.
- `data` is NOT built in: `data.flights` parses to a placeholder (`Ph`) with `unresolved: ["data"]`. In BUI `data` is a reserved global; the conformance test ignores that name.
- Built-in functions (language level, all `@Name`): `Count First Last Sum Avg Min Max Sort Filter Round Abs Floor Ceil Each`. `Filter(array, field, op, value)` with op in `== != > < >= <= contains`; `Sort(array, field, "asc"|"desc")`; `Each(array, varName, template)` is lazy. `data.rows.field` plucks a column.
- Built-in actions: `Run Set Reset ToAssistant OpenUrl` and `Action([...])`. `@ToAssistant(message, context?)` takes ONE optional context value, so BUI uses `@ToAssistant("Pick this", {flight: $f, seats: $n})`. The spec's variadic form `@ToAssistant("x", $a, $b)` is not OpenUI; dropped.
- `Concat`, `Format`, `Join`, `Map`, `If`, `Upper`, `Slice`, `Today`, `AddDays`, `FormatDate`, `Eq` are NOT built in: OpenUI treats them as app-registered library functions (unknown `@Name` gives `unknown-function` and evaluates to null). BUI registers them as library functions, still valid OpenUI shape.
- Unknown component: error `unknown-component`, node dropped. Missing required prop after a drop: `null-required`, parent redacted. Never throws.
- Streaming: an unclosed string/bracket autocloses; nodes are marked `partial: true`, `meta.incomplete: true`.
- Strings: `\" \\ \n` escapes; no HTML interpretation anywhere in the parser.

## Divergences we keep on purpose
No `Query`/`Mutation`/`@Run`; `@OpenUrl` only through the safe-URL path; BUI limits (size, depth, nodes, call budget); the library-function set above.
