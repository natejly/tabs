# Tabs audit: Bot tools (definitions, validation, results)

Checkout: `/Users/natejly/Desktop/personal-agent/wt-graph` at origin/build fcaede318. Paths below are relative to it.
Method: code reading only. Nothing was built, run or tested, so every finding is from the source; the confidence column says how sure the reading is.
None of the open PRs (#1512, #1513, #1517, #1518, #1519) touches the files named here.

## Findings

| id | sev | kind | where | one line |
|---|---|---|---|---|
| tools-core-01 | critical | bug | plugins/files/disk.ts:267 | Moving or renaming a text file that grew past 1 MiB replaces it with an empty file |
| tools-core-02 | medium | bug | plugins/files/disk.ts:258 | Moving a non-UTF-8 text file rewrites it with U+FFFD in place of every non-ASCII byte |
| tools-core-03 | high | security | plugins/files/disk.ts:680 | A process in the Bot's box can race a folder-to-symlink swap and get host files copied into `.history` |
| tools-core-04 | high | reliability | sandbox/runtime.ts:47 | python_run and deck tools cannot install their runtime when the app is started from Finder (PATH has no node/npm) |
| tools-core-05 | medium | ux | plugins/python/tools.ts:141 | python_run returns only the last 2,000 characters of stdout, marked by a bare "…" |
| tools-core-06 | medium | reliability | plugins/python/tools.ts:113 | python_run and deck_build ignore Stop; files and a Delivered card appear after the turn was stopped |
| tools-core-07 | medium | ux | plugins/files/attread.ts:108 | Self-paging read tools return 60,000 characters, above the 25,000 spill threshold, so each page is cut to a 6,000-character view |
| tools-core-08 | medium | bug | plugins/files/tools.ts:286 | file_read answers "version N" and an empty body for a text file over 1 MiB |
| tools-core-09 | medium | missing_capability | snapshot.ts:181 | A Bot in Plan mode on a Claude or OpenAI model has no web tool at all |
| tools-core-10 | medium | ux | snapshot.ts:92 | The 200-character clip cuts load-bearing text out of built-in property descriptions |
| tools-core-11 | medium | bug | plugins/web/tools.ts:166 | web_fetch drops the "cut at 1 MB" flag for HTML and text, so a truncated page reads as complete |
| tools-core-12 | medium | missing_capability | plugins/web/tools.ts:92 | Local web_fetch returns one flat line: no links, no line breaks, numeric entities left raw |
| tools-core-13 | medium | missing_capability | plugins/web/index.ts:17 | Web search on Fireworks, local, custom and CLI models needs BRAVE_API_KEY in a .env file; there is no Settings field |
| tools-core-14 | low | bug | plugins/genui/deck/tools.ts:76 | deck_build reports an old .pptx as built when the new script saved nothing |
| tools-core-15 | low | bug | tools/documents.ts:53 | write_document with an unknown or foreign documentId silently makes a new document |
| tools-core-16 | low | bug | plugins/google/tools.ts:373 | calendar_update cannot clear attendees, location or description, and still reports success |
| tools-core-17 | low | bug | plugins/google/tools.ts:502 | drive_search sends a plain phrase containing "contains" as a raw Drive query |
| tools-core-18 | low | ux | tools/edit.ts:14 | host_edit_file and box_edit_file cannot match multi-line text in CRLF files |
| tools-core-19 | low | reliability | plugins/web/tools.ts:202 | Brave web_search has no timeout of its own |
| tools-core-20 | low | ux | plugins/canvas/tools.ts:132 | canvas_style is not marked readOnly |
| tools-core-21 | low | perf | tools/output.ts:29 | output_read reads `limit` but does not declare it; a spilled result is read 8,000 characters at a time |
| tools-core-22 | low | bug | outputs.ts:24 | A spilled result over 5,000,000 characters is stored cut, but the note gives the full length |

All paths in the table are under `packages/server/src/`.

---

### tools-core-01 (critical, bug): moving a text file that grew past 1 MiB empties it

File: `packages/server/src/plugins/files/disk.ts:267` (root cause at 169-181, 258, 354-357, 626).

Scenario. A Bot writes `runs/train.log` (or `data.csv`, `notes.jsonl`). It starts small, so it is indexed as a text file. A shell, Claude Code or a script appends to it until it is over 1,048,576 bytes. `reconcile` keeps the entry's text kind (line 626), records `h = "big:<size>:<mtime>"` and takes no history snapshot. Now the file is moved or renamed by any of: `file_move`, the `rename` op of `file_edit`, the owner's rename, folder rename or drag in Files (`plugins/files/routes.ts:55,73,87`), or a transfer to a crew (`plugins/files/tools.ts:162,169`). `move()` calls `get()`, whose `text()` returns `''` for a file over `MAX_TEXT`. `put()` then builds `body = Buffer.from('')`, its sha1 differs from `big:...`, and `atomicWrite(abs, body)` writes 0 bytes over the file it has just renamed. The tool answers "Moved to ...". The newest history snapshot, if any, is the last version under 1 MiB. Renaming a folder does this to every large text file inside it. The same happens when the file is unreadable at that moment (`readFileSafe` returns undefined, `?? ''`).

Why tests miss it. `disk.test.ts` moves only small UTF-8 files ("history: a rename or move takes the history with it", "tools: nested create, list by folder, move ..."). No test has a text-kind entry over `MAX_TEXT`, or an unreadable file, going through `put`.

Smallest fix. One guard in `put`: when `prev` exists and the caller did not change the text, do not write content. Simplest form: `move()` only renames (`moveOnDisk` plus the index update); or in `put`, skip `atomicWrite` when `prev.h` starts with `big:` or `err:` (the store never held this file's text). Fixing it in `put` covers every caller.

Confidence: high.

### tools-core-02 (medium, bug): non-UTF-8 text files are rewritten lossy on move

File: `packages/server/src/plugins/files/disk.ts:258` (with `hash()` at 675-684).

Scenario. A Windows-1252 CSV exported from Excel lands in a Bot's folder (shell, python_run output, Finder). `hash()` sees no NUL, so it is adopted as text with `h = sha1(raw bytes)` and `text = b.toString('utf8')`, which turns every invalid byte into U+FFFD. On any move, rename or transfer, `put` re-encodes that lossy text, the sha1 differs from `prev.h`, and the file is rewritten with `EF BF BD` in place of every accented character. History holds the lossy text too, so the original bytes are gone. A text-named file that later became binary is corrupted the same way.

Why tests miss it. No test puts non-UTF-8 bytes in a text-kind file. `requireUtf8` (`tools/edit.ts:21`) protects only the raw host and box editors.

Smallest fix. The guard from tools-core-01: a path-only `put` never rewrites bytes.

Confidence: high.

### tools-core-03 (high, security): box-to-host file read through a symlink race in reconcile

File: `packages/server/src/plugins/files/disk.ts:680` (walk at 578-592; `readFileSafe` in `plugins/files/paths.ts:125-133`).

Scenario. The Bot's files folder is mounted read-write in its box (`/home/box/files`), and `.history` sits inside it (disk.ts:93-95 says so). The code already treats links planted by the box as hostile, but every check is check-then-use. `reconcile` lists a folder with `readdirSync(dir, { withFileTypes: true })`, skips entries that are symlinks at that instant, and later opens each file with `readFileSafe(abs)`. `O_NOFOLLOW` covers only the last path component. A hostile process in the box (a malicious postinstall script, or a command from injected text) keeps a real folder `a/` with a decoy file `a/id_ed25519`, and toggles `a` between that folder and a symlink to `/Users/<owner>/.ssh` in a tight loop, touching a file to trigger reconciles. When the parent listing sees a folder and the later open sees the symlink, `hash()` reads the host's `~/.ssh/id_ed25519`, the entry is adopted as text, and `snap()` writes the content to `.history/a/id_ed25519/1` inside the folder the box can read. No model call is involved. Any host text file under 1 MiB that the server user can read is reachable (keys, `.env` files, CLI credentials). The read path through `text()` re-checks with `realpathSync` just before reading, which narrows the window; `reconcile` has no re-check at all.

Why tests miss it. `safety.test.ts` and `disk.test.ts` ("a symlink anywhere on the way is refused") plant a static link before the call. Nothing swaps a folder between the listing and the open.

Smallest fix. Make `readFileSafe` take the root: after `openSync`, require `realpathSync(abs)` to be under the real root and `lstatSync(real)` to have the same `ino`/`dev` as `fstatSync(fd)`. A swapped parent then fails either way (still a link: outside the root; swapped back: different inode). Pass the root from `hash()` and `text()`.

Confidence: medium. The race is reasoned from the code, not demonstrated.

### tools-core-04 (high, reliability): sandbox runtime install cannot find node, npm (or python3) under a GUI PATH

File: `packages/server/src/sandbox/runtime.ts:47` (used at 109-113; install env at 108).

Scenario. Tabs.app is started from Finder or the Dock, so the server's PATH is `/usr/bin:/bin:/usr/sbin:/sbin`. node comes from nvm or Homebrew. The first `python_run`, `deck_build` or `deck_render` calls `ensureRuntime`, whose `install()` looks up `python3`, `node` and `npm` with `defWhich`, which searches only `process.env.PATH`. It throws "node and npm are required to install the sandbox toolchain". python_run is a default tool for every Bot, and it never works on that machine. Other plugins already handle this (`findCli`/`binDirs()` in `plugins/computer/backend.ts:33-50`, `mcp/stdio.ts:90`, `retrieval/filesearch.ts:51`). It is masked where a dev run from a terminal already installed the runtime into the same data root.

Why tests miss it. Runtime tests inject `which`/`exec`, or run from a dev shell whose PATH has node. No test uses a GUI-app PATH.

Smallest fix. `defWhich` searches `[...PATH, ...binDirs()]`, and the install `env.PATH` gets the same list.

Confidence: medium. Not run; the packaged app passing its env through unchanged was read in `packages/desktop/src/main/paths.ts`.

### tools-core-05 (medium, ux): python_run shows only the tail of stdout

File: `packages/server/src/plugins/python/tools.ts:141` (`tail` in `sandbox/sandbox.ts:46`).

Scenario. The description says "print results to stdout". A script prints a 60-row table or several summaries (6,000 characters). The result carries `stdout:` plus the last 2,000 characters behind a single "…" (stderr: 1,000). The head is not stored anywhere, although the sandbox kept up to 1 MB and the loop would spill a long result for `output_read`. The model answers from the tail. The description also never states the 120 s and 2 GB limits, and a timeout reads "exit null (stopped: timeout)" with no number.

Why tests miss it. `python.test.ts` checks the failure message's stderr tail; no test prints more than 2,000 characters on a successful run.

Smallest fix. Return stdout and stderr whole (already capped by `maxStdioBytes`) and let the loop's spill handle length; add "120 s, 2 GB" to the description and the timeout message.

Confidence: high.

### tools-core-06 (medium, reliability): python_run and deck_build do not stop on Stop

File: `packages/server/src/plugins/python/tools.ts:113` (also `plugins/genui/deck/tools.ts:75`; `SandboxJob` in `sandbox/sandbox.ts:12-30` has no signal).

Scenario. The owner presses Stop while a script runs. `raceRun` (`loop.ts:73-85`) rejects and the turn ends, but `runSandboxed` was given no signal, so the script runs on for up to 120 s. When it exits, the tool body continues: it adopts the outputs into the Bot's files and calls `postDelivered`, so a Delivered card appears in the chat after the stop.

Why tests miss it. No test aborts a turn during a sandbox run.

Smallest fix. Add `signal` to `SandboxJob` and call the existing `kill()` on abort; in python_run and deck_build, skip adoption and the card when `c.signal.aborted`.

Confidence: high.

### tools-core-07 (medium, ux): page sizes of self-paging read tools exceed the spill threshold

File: `packages/server/src/plugins/files/attread.ts:108` (spill at `loop.ts:2177`; also `plugins/mac/tools.ts:171` and `plugins/meetings/tools.ts:61`).

Scenario. `attachment_read` returns up to `READ_CHARS` = 60,000 characters per call with a header "lines 1-900; continue with from=901". The default spill threshold is 25,000 (`packages/protocol/src/index.ts:404,411`; lean 10,000; generous 60,000, which a full page plus header still exceeds). So every full page is spilled: the model sees the header, 4,000 characters, the last 2,000, and a note to use `output_read`, which reads 8,000 per call. It either makes seven more calls per page or follows the header to `from=901`, having read a tenth of the page. Same for `host_read_pdf` (60,000) and `meeting_transcript` (60,000); `web_fetch` (20,000) hits it on the lean profile.

Why tests miss it. `attread.test.ts` calls the tool directly; the loop tests for spill use plain tools. Nothing runs a full-budget read through `runTool`.

Smallest fix. In these tools, size a page to `min(READ_CHARS, spillChars - 1000)` (the setting is reachable from `ToolCtx`).

Confidence: high.

### tools-core-08 (medium, bug): file_read returns an empty body for a large text file

File: `packages/server/src/plugins/files/tools.ts:286`.

Scenario. For a text-kind file over 1 MiB (see tools-core-01), `f.text` is `''`, so `file_read` returns `version 7\n` and nothing else, as a success. With `from`/`to` it returns "lines 1-0 of 1". The model concludes the file is empty and may replace it with `file_edit` `replace_all`. The same output appears for a file that could not be read.

Why tests miss it. No test reads a text-kind file over `MAX_TEXT`.

Smallest fix. In `file_read`, when the text is empty and the entry's size is not 0, throw: "this file is N bytes, over the 1 MiB limit for file_read; read it with python_run or the shell".

Confidence: high.

### tools-core-09 (medium, missing_capability): no web tools in Plan mode on Claude or OpenAI models

File: `packages/server/src/snapshot.ts:181` (with `plugins/web/index.ts:45`).

Scenario. Plan mode builds the snapshot with `readOnly` on. Line 181 drops every server tool (`if (!readOnly && take(name))`). For an Anthropic model the web plugin's `forProvider` returns the two server tools and no local tool, so the Bot gets neither `web_search` nor `web_fetch`. On OpenAI it keeps local `web_fetch` but loses search. A Fireworks Bot in Plan mode keeps both local tools, since they are marked `readOnly: true`. So the planning mode, where looking things up matters most, has no web on the default provider.

Why tests miss it. `web.slot.test.ts` covers providers and the Brave choice, never with `planMode`; the Plan-mode tests in `loop.test.ts` do not look at web tools.

Smallest fix. Pass `readOnly` to `forProvider` and have the web plugin return its local read-only tools when server tools are withheld; or let a manifest name its server tools that only read.

Confidence: high on the mechanism; the comment at snapshot.ts:83 shows server tools are left out on purpose, so the gap may be a known trade-off.

### tools-core-10 (medium, ux): the 200-character clip removes instructions from built-in schemas

File: `packages/server/src/snapshot.ts:92` (applied to every tool at line 235).

Scenario. `clipDesc` cuts each property description to 200 characters (back to the last sentence end). Twelve built-in properties are longer, and the model never sees their tails. Examples: the routine `trigger` (`tools/routines.ts:10`) loses the `{kind:"plugin",pluginId,event,key?}` form, its `gmail.new_mail` example and "Default: cron"; `machine` on every host tool (`plugins/mac/tools.ts:46`) loses "make one call per computer" and the rule that session tools must name the same computer; `write_document` content (`tools/documents.ts:22`) loses the allowed-HTML list; seven properties of the coding tool (`plugins/claude-code/tools.ts:289-305`) lose, among others, "Default: same worktree, the old one ends. With worktree 'new': a fork into a new worktree, the old one keeps running" and the `all idle` form of end.

Why tests miss it. `eval/context.eval.test.ts:45` checks that clipping happens; nothing checks that built-in descriptions fit, so the loss is silent.

Smallest fix. A test in the style of `toolrefs.test.ts` that fails when a built-in property description exceeds `DESC_MAX`, then shorten the twelve or move the tail into the tool description.

Confidence: high (lengths measured with a static scan of the source).

### tools-core-11 (medium, bug): web_fetch hides the 1 MB cut for HTML and text

File: `packages/server/src/plugins/web/tools.ts:166` (cut set at 147, used only for PDFs at 162).

Scenario. A page over 1 MB of HTML is cut mid-document. `res.cut` is ignored for HTML and text. If the cut falls inside a `<script>` or `<style>`, `htmlToText` cannot match the unclosed block and returns its JavaScript as page text. The result says "showing characters 0-20000 of N" where N is the length of the truncated text, with no sign that the page was cut. The model treats it as the whole page.

Why tests miss it. `index.test.ts:130` serves 1.5 MB of text and asserts only the first window.

Smallest fix. In the text branch, when `res.cut`, drop an unterminated `<script|style` tail and append "[the page was cut at 1 MB; the rest was not read]".

Confidence: high.

### tools-core-12 (medium, missing_capability): local web_fetch output has no links or structure

File: `packages/server/src/plugins/web/tools.ts:92`.

Scenario. On every model that uses the local `web_fetch` (OpenAI, Fireworks, local, custom), `htmlToText` removes all tags and collapses all whitespace to single spaces. Link targets are gone, so the Bot cannot go from an index page to the page it needs. Code samples lose their line breaks. Only six entities are decoded, so `&#8217;`, `&mdash;` and the like stay raw. Claude Code's fetch gives its agent markdown with links.

Why tests miss it. The one test (`index.test.ts:204`) asserts that tags are stripped.

Smallest fix. In `htmlToText`: write `<a href>` as "text (url)", turn `<br>`, block ends and `<pre>` lines into newlines before collapsing spaces, and decode numeric entities. About ten lines, no dependency.

Confidence: high.

### tools-core-13 (medium, missing_capability): web search off by default outside Claude and OpenAI

File: `packages/server/src/plugins/web/index.ts:17` (hint at 38, context note at 49-54).

Scenario. A Bot on Fireworks, a local model, a custom endpoint or a CLI chat model gets `web_search` only when `BRAVE_API_KEY` is in the server's environment. No Settings field or guide page sets it (no reference outside the web plugin). The owner has to edit a `.env` file by hand. Until then the Bot is told "you have no web search here".

Why tests miss it. `web.slot.test.ts:45` asserts exactly this behaviour; there is no test for a way to set the key.

Smallest fix. A sealed Settings field for the Brave key, read where `process.env.BRAVE_API_KEY` is read now.

Confidence: high.

### tools-core-14 (low, bug): deck_build can report a stale deck

File: `packages/server/src/plugins/genui/deck/tools.ts:76`.

Scenario. A job folder already holds `deck.pptx` from an earlier build. A new script for the same `job` exits 0 without saving. `made` lists every `.pptx` in the folder, so the tool answers "Built decks/<job>/deck.pptx" and posts a Delivered card for the old file.

Why tests miss it. `deck.test.ts` builds into fresh jobs.

Smallest fix. `made = changedSince(before, snapshotDir(outDir)).filter(isPptx)` (both helpers are already used two lines below).

Confidence: high.

### tools-core-15 (low, bug): write_document silently makes a new document for a bad documentId

File: `packages/server/src/tools/documents.ts:53` (tsx branch at 45-50).

Scenario. The model passes a `documentId` that is mistyped, belongs to another Bot, or is not a markdown file. The markdown branch creates a new file and answers "Saved document <new id>". The tsx branch answers "Updated document <new id>" when the id exists but belongs to another Bot. The owner ends up with duplicates while the model believes it updated the original.

Why tests miss it. Tests cover update of an own document and create without an id.

Smallest fix. When `documentId` is given and does not resolve to a document this call may replace, throw "No such document <id>".

Confidence: high.

### tools-core-16 (low, bug): calendar_update cannot clear fields

File: `packages/server/src/plugins/google/tools.ts:373`.

Scenario. "Remove all guests" becomes `attendees: []`. `clean()` drops empty arrays, so the PATCH carries no attendees and nothing changes; `location: ""` and `description: ""` are dropped by `opt()` the same way. The tool returns the event as a success and `verifyEvent` compares only the fields that were sent.

Why tests miss it. Update tests send non-empty values.

Smallest fix. Build the PATCH body without `clean()` for keys the model sent explicitly (`'attendees' in i` sends `[]`; an empty string clears the field).

Confidence: high.

### tools-core-17 (low, bug): drive_search misreads plain phrases as Drive queries

File: `packages/server/src/plugins/google/tools.ts:502`.

Scenario. `drive_search {query: "doc that contains the budget"}` matches `/\b(contains|=|in parents)\b/` and is sent raw as `q`. Google answers 400 "Invalid Value", and the tool error does not say why.

Why tests miss it. Tests use a single word and a real Drive query.

Smallest fix. Treat the input as a Drive query only when it matches a query shape (`<field> contains '`, `<field> = '`, `'...' in parents`).

Confidence: high.

### tools-core-18 (low, ux): raw file editors cannot edit CRLF files across lines

File: `packages/server/src/tools/edit.ts:14`.

Scenario. `host_edit_file` or `box_edit_file` on a CRLF file with a multi-line `old`: the model writes `\n`, the file has `\r\n`, and the exact match fails with "old not found ... re-read the file". Re-reading does not help. The Library editor already has a tolerant match (`looseMatch` in `plugins/versioned.ts`).

Why tests miss it. Edit tests use LF text.

Smallest fix. In `replaceText`, when there is no match and the text contains `\r\n`, retry with `old` and `new` converted to CRLF.

Confidence: medium.

### tools-core-19 (low, reliability): Brave search has no timeout

File: `packages/server/src/plugins/web/tools.ts:202`.

Scenario. `braveSearch` calls `fetch` with only the turn's signal. If the API accepts the connection and stalls, the turn waits for the fetch defaults (minutes) or the 10-minute tool deadline. `fetchPage` has a 45 s total deadline; search has none.

Why tests miss it. The test uses a fake fetch that answers at once.

Smallest fix. `signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)])`.

Confidence: medium.

### tools-core-20 (low, ux): canvas_style is not readOnly

File: `packages/server/src/plugins/canvas/tools.ts:132`.

Scenario. `canvas_style` only returns the owner's style guide, but without `readOnly: true` it is not offered in Plan mode and is refused there, so a Bot planning a dashboard cannot read the guide its own description tells it to read first.

Why tests miss it. No test lists which tools are read-only.

Smallest fix. Add `readOnly: true`.

Confidence: high.

### tools-core-21 (low, perf): output_read hides its `limit`

File: `packages/server/src/tools/output.ts:29` (handler at 35).

Scenario. The handler accepts `limit` up to the spill size, but the schema lists only `id`, `offset` and `query`, and strict mode forbids undeclared keys. Reading a 100,000-character result takes 13 calls of 8,000.

Why tests miss it. The tests call the handler with `limit` directly.

Smallest fix. Declare `limit` in `properties`.

Confidence: high.

### tools-core-22 (low, bug): spill note overstates what was stored

File: `packages/server/src/outputs.ts:24` (note built at 95).

Scenario. A result over 5,000,000 characters is stored cut to `STORE_MAX`, but `spillView` prints the full length. Reading past 5,000,000 answers "offset is past the end; the output has 5000000 chars", which contradicts the note.

Why tests miss it. No test spills more than `STORE_MAX`.

Smallest fix. Build the note from the stored length and add "(cut at 5,000,000)".

Confidence: high.

## Checked and found sound

- web_fetch SSRF guard: each hop resolved and checked, canonical hostnames, v4-mapped, NAT64 and 6to4 forms, mixed DNS answers blocked, connection pinned to the checked address, protocol checked per hop, 5 redirects, 45 s total deadline, 1 MB and 20 MB body caps.
- Static path safety in the files plugin: `cleanRel`, `resolveIn`, `assertUnder`, dot names and hidden folders refused, a symlink already in place refused for reads and writes, links under `.history` and `.trash` removed.
- File tool scoping (`canTouch`, `ownerOf`, `@crew/` only for members).
- file_search: ripgrep called with `-F` and `--`, no link following, hits mapped to index ids; hybrid search falls back to keyword results when the embedder is down (`plugins/retrieval/store.ts:274`).
- `versioned()` edit ops: atomic, stale-base rule, uniqueness of `str_replace`.
- Outputs store: id pattern, per-Bot ownership, taint carried to whoever reads a spill, 7-day sweep.
- `skill_file` limited to the manifest's file list and regular files.
- python_run input staging (`resolveIn`, exclusive copy, attachment ownership) and output adoption or removal; nothing left for the scanner to adopt as clean.
- export_pdf: served from a throwaway localhost page under a `sandbox` CSP, all other traffic to a dead proxy, scripts and meta refresh stripped, images resolved through `resolveIn`.
- library_export: protected destinations refused, exclusive create unless overwrite, per-call caps, `device` fields set in `prepare` and never taken from the model.
- mac tools: `prepare` strips model-supplied device fields; tmux arguments quoted; audit view redaction.
- imessage: recipient resolved server-side before the card, one person only, 90 s hold, rate limit checked before and at send, `run` re-validates the prepared input, sweep never retries, a send interrupted by a restart is marked failed rather than resent.
- google: per-tool access level on every account path, GET-only retries with a 30 s timeout, attachments streamed to disk, truncation flags on lists, `account: "all"` reports per-account failures.
- routines: ownership checks, pointer-only prompt guard in `prepare` and `run`, gated after outside content, 50 active cap.
- notify: length caps, gated when tainted, not counted as a send.
- meetings: scoped to the calling Bot, invite-sourced fields taint the turn, keyword fallback.
- Strict-mode schema closing (`closeObjects`), unique tool names, every tool name mentioned in prompts exists.
- Tool-attached images: attachment images are bounded at upload (`plugins/files/attach.ts:127-130`) and older images are pruned.
- capture and activity define no tools.

## Not covered

- `tools/planDag.ts` not read; `tools/task.ts` read only for definitions and the start of `startTask` (worker run, retry and routing paths not audited).
- Files plugin: `attach.ts`, `upload.ts`, `libupload.ts`, `officesave.ts`, `officepdf.ts`, `routes.ts`, `thumb.ts`, `review.ts`, `change.ts`, `widgets.ts`, `migrate.ts`, `library.ts`, `outputs.ts`, and the body of `share.ts`.
- `plugins/canvas/{live,trash,pdf}.ts`, `plugins/genui/deck/py/*`, `plugins/web/present.ts`.
- Google: OAuth and token refresh, `outbox.ts`, `mail.ts`, `calendar.ts`, `verify.ts`, `compose.ts`. iMessage `host.ts` and widgets. `plugins/notify/push.ts`. The daemon side of the mac tools.
- Nothing was executed. The race in tools-core-03 and the PATH failure in tools-core-04 are not demonstrated; the spill interplay (07) and the clip losses (10) come from reading plus a static scan.
- Provider behaviour of the server web tools and real strict-mode rejections.
- `box_*`, browser and computer tools belong to other plugins and were not audited here.
- `docs/tool-scope.md` was read for design only; `tool_search` and `load_tools` behaviour was not audited.
- Cost of the full folder reconcile that `find()` runs on every file tool call (`plugins/files/tools.ts:226-227`) was noted, not measured.
