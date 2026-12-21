# TAB-1 review 1 (feat/tab-1-field-hooks, 150a6ff296f2030dbff746d5b40d741318cd9bfd)
Verdict: pass.

## Closed items
- Base: 0 behind origin/build (68a506a21); `git merge-tree --write-tree --name-only origin/build HEAD` is clean.
- Finding 1/2/5/8 (hosts and props): diff read. With no contribution, `ComposerField` returns `plain` with the same ref; wrapper only when a textarea contribution applies. `RichField`, `FileEditor` use a Compartment reconfigured on late arrival; `CodeSurface` overlay is a sibling in `.fr-stage`; `NewTabCoding` and both composers pass the three props.
- Finding 3 (net): `signal` goes into `withTimeout`; abort skips refresh and retry, also when it aborts during `refresh()`; `quiet` rethrows the 401 and skips `onAuthExpired` in both branches. My probes: 401 plus abort raises no expiry; 401 not quiet expires once.
- Finding 4/6/7/9: `fields` in snapshot honours `requires`; `place: 'chat'` needs no change; `fieldChords.ts` matches the trigger on `code`; the `.field-wrap` rule is a descendant-selector-safe wrapper; `secret` yields NONE before `applies` is called.
- Added tests fail without the fix: parent `net.ts` and `shared` checked out, `netAbort.test.ts` 3 pass, 3 fail; tree restored (git status clean).
- Tests: fieldExtensions, netAbort, fieldChords, appChords, webChords, pluginHost, connReliability, offlineQueue all green (55 of 55 plus my probe file).
- Typecheck `pnpm -C packages/desktop typecheck` (node and web tsconfigs): exit 0, no errors, run by me after restoring the tree.
- `pnpm test:scoped --no-e2e`: 27 pass, 0 fail.
- Scope: no feature names in core files; glass.css untouched; `api.ts` untouched.

## Blocking items
None.

## Minor items
- `createFieldLoader.load`: a loader whose `load()` throws synchronously (not a rejected promise) makes `Promise.all` reject. `useFieldExtensions` calls `.then` with no catch, so it is an unhandled rejection and the field never becomes ready. Probe: `textarea: { load: () => { throw new Error('boom') } }` then `await loader.load(c)` rejects. Fix: wrap in `Promise.resolve().then(() => c.cm?.load())`. Real plugins use `() => import()`, so this is unlikely.
- `fields` in the snapshot gets a new array on every `publish()`, so toggling any unrelated plugin rebuilds `matching`, so every controller detaches and reattaches and CodeMirror extensions are rebuilt (reconfigured). This is harmless with no contribution (NONE is stable) but can reset plugin state mid-typing when a plugin is toggled. Fix: keep the `fields` array identity when its entries are unchanged.
- A textarea composer remounts once when a textarea contribution first applies (wrapper appears), which can drop focus; spec accepted this.
- The manual Playwright smoke and before/after screenshots were not done (the fixer said so); string-compare test covers the no-plugin markup. `pnpm i18n:check` fails on origin/build already (not TAB-1).
- The first typecheck run I started overlapped my parent-checkout proof, so I discarded it and re-ran on a clean tree.

## Commands run
- git fetch origin; git merge-tree --write-tree --name-only origin/build HEAD (clean); git diff origin/build...HEAD (read).
- heavy.sh tsx --test (7 spec files plus probe): 56 tests, 55 pass, the 1 failure was my sync-throw probe (confirms the minor item); the probe file was deleted.
- Parent checkout proof of net.ts and shared, then `git checkout HEAD -- packages/desktop/src`: status clean.
- heavy.sh pnpm test:scoped --no-e2e: 27 pass. heavy.sh pnpm -C packages/desktop typecheck: exit 0.
