# TAB-1: field-extension hook and abortable request

Generic desktop hooks that later tab-completion packages build on. With no plugin contributing `fields`, every host renders and behaves as before.

## What changed
- `R/lib/fieldExtensions.ts` (new): `FieldInfo`, `FieldsContribution`, `TextareaController`, `useFieldExtensions`. Plugins add CodeMirror extensions or a textarea controller (keys, input, an overlay beside the field); loaders are dynamic imports, cached, and may resolve late.
- `fields` on `DesktopPlugin` and the plugin snapshot (honours `requires`).
- Hosts call it: `ComposerField` (wrapper `div.field-wrap` only when a textarea contribution applies) and `RichField`, `FileEditor`, `CodeEditor`, `NewTabCoding`. The composers pass `pickerOpen`, `dictating`, `agentId`.
- `R/lib/net.ts`: `request` takes optional `{ signal, quiet }`; an abort skips the 401 refresh and retry; `quiet` does not expire the sign-in.
- `D/shared/fieldChords.ts`: `FIELD_CHORDS` and `matchFieldChord` (Alt+Backslash matched on the key code).

Finding ids: TAB-1 findings 1 to 9 (spec audit-1219/qa/fix-TAB-1.md).

## Tests
`fieldExtensions.test.ts` (10), `netAbort.test.ts` (6), `fieldChords.test.ts` (4); `appChords`, `webChords`, `pluginHost`, `connReliability`, `offlineQueue` stay green. Six tests fail against the parent versions of net.ts, pluginHost.ts, ComposerField.tsx, RichField.tsx and composer-shell.css. `pnpm test:scoped --no-e2e` 27 pass; typecheck 0 errors.

## Behaviour the owner will notice
None. No UI strings, no visible change without a contributing plugin.

## Screenshots
None taken (no visible change); see the spec's Round 1 for why.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
