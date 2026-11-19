# QA 2026-10-25: files, fullscreen viewer, HTML files, Computer screen, box dock, handoff thumbnail

Headless shard, run on branch `qa-files-computer-1025`, which was cut from `origin/build` at e32bedf8 and later merged with build at 6c08b696. This run did no packaging, no full app build and no device install. Node 22, Electron e2e against throwaway servers only. Scope is limited to flows changed today: #203 (handoff thumbnail), #204 (HTML canvas render), #210/#217 (fullscreen edit, back arrow, X, auto-open off), #214 (box desktop dock), plus the file-card toggle commit f5df62ad.

## Results

| Feature | Check | Result |
|---|---|---|
| File card in chat, no auto-open side panel | Code check (`Chat.tsx` no longer dispatches on `artifact` events), e2e `file-card-toggle`, `fix-fullscreen-back-arrow` | Pass |
| Fullscreen Edit: raw source, Cmd+S saves a new version, Esc and Done return to rendered | New e2e `qa-files-computer-1025` (checks version bump and text over the API), `mdedit`, `wt-files`, unit `editing`, `fileview` | Pass, after the stale-spec fixes below |
| Fullscreen X goes to the library, back arrow returns to the picker | e2e `fix-fullscreen-back-arrow`, `qa-files-computer-1025`, `library-fullscreen` | Pass. On desktop, fullscreen opens only from the Files page (view `library`), so X and Back end on the same page. Back keeps the picker state |
| HTML files render as real pages with a source toggle | `qa-files-computer-1025`: fullscreen `canvas://f/` iframe, Edit source / Rendered; Bot panel `View source`. Unit `canvas` (file URL round trip) | Pass |
| Bot panel Library: close a file and get back to the list | e2e `wt-files` test 3, `qa-files-computer-1025` | **Failed (product bug), fixed** |
| Computer screen is the default view | e2e `computer-default-screen`, `box-screen-qa`, unit `screen`, `screenLink` | Pass |
| Box desktop dock | Server unit tests `plugins/computer/*` (image pin, docker display, browser-up) | Pass (unit only; no box image build or live container) |
| Handoff thumbnail | `computer/handoff.test.ts`, `notify.test.ts` | Pass |
| Area unit tests | Desktop: 17 files, 96 tests. Server: `plugins/computer`, `plugins/files`, `canvas`, `docs`, `notify`, 247 tests | Pass (4 Docker-only tests skipped) |
| Typecheck | `pnpm typecheck` | Pass, before and after merging build |

E2E summary after the fixes: 18 of 18 area specs pass on large-dark. The new spec, `wt-files` and `mdedit` also pass on small-light.

## Bugs found

1. **Side-panel text files could not be closed (product).** f5df62ad took Close out of the file toolbar to declutter the chat file card. Two places still relied on it. A text file opened from the Bot panel's Library tab replaced the list and left no way back except switching tabs. A single side-panel tab had no Close either, because the tab bar's X only appears with two or more tabs. Binary files kept their Close. Fix: `DocCanvasView` renders Close whenever the host passes `onClose`. Only the side panel and the Bot-panel Library pass it, so fullscreen and the toolbar itself are unchanged.
2. **`mdedit.spec.ts` was stale.** It expected notes.txt to open straight into the editor. Since #217, fullscreen opens rendered and you click Edit first.
3. **`wt-files.spec.ts` was stale.** It still looked for "Open in chat", which was renamed to Fullscreen. It also sent its second Escape while the editor was still mounted, and FullView leaves Escape inside `.cm-editor` to the editor. The spec now waits for the editor to close between the two presses.

## PRs merged

- #223 (c887607c): the Close fix, the spec fixes and the new `qa-files-computer-1025` spec.

## Left open

- Not covered: the packaged app, a live box container (dock icons, the visible desktop), the iOS viewer changes in #217, and a real agent writing a file mid-chat (auto-open off is only checked in the code and by a weak e2e).
- `fix-fullscreen-back-arrow.spec.ts` "auto-open" test swallows its own failure with `.catch`, so it can never fail. It should send an artifact event and assert the panel stays closed.
- The `scoped` CI check still doesn't start (GitHub billing). Merges rely on local verification.
