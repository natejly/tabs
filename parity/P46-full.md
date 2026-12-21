# P46 File viewer and editing: full pass (feat/parity-p46-rest)

First pass: #1560. This pass builds what #1560 listed as left out.

## Built in this pass (rows terminal-files-35, 36, 38, 42, 43, 48, 52; 41 was done in #1560 and checked)
- 35: Word wrap default comes from a registry setting (Settings > coding > "Word wrap in the file viewer", `fileWrap`, default on, like T3); the viewer's Wrap button still overrides it per browser. Line numbers now work while wrapped (the gutter numbers a wrapped line once, the `:line` band and review bars follow the wrapped rows). Shebang-only scripts get a language from the interpreter. Legacy encodings (GBK, Big5, EUC-KR, Shift JIS, KOI8-R, Windows-1251, Windows-1252) are detected on the server, decoded, and shown read-only with a note. Large text is drawn as virtualized blocks.
- 36: Original line endings (CRLF, mixed) are kept on save (a textarea only holds LF). A failed save with no connection or a 403 keeps the edit, shows why, and retries every 5 s and on `online` ("write access" banner). A file renamed or deleted while open shows a banner and does not come back. SVG gets a Source/Image toggle so its source can be edited.
- 38: Find in file (Cmd/Ctrl+F in the preview, count, Enter / Shift+Enter, Esc), relative images load from the worktree, heading links (`#anchor`) scroll in the preview, the preview takes the keyboard (Space, PageDown, Home, End). Math and chunked block rendering already came with the shared Markdown component.
- 42: HEIC/HEIF and TIFF previews (macOS `sips` on a temp copy of the bytes already read under the confinement checks), Save image, Copy full path, Copy relative path, Copy URL (file://, files on this computer), reload on mtime change (not just size).
- 43: Audio waveform scrubber (click, drag, arrow keys +-5 s, Home/End, Space), time readout, "No preview ... Save" card when the engine cannot decode; Save video.
- 48: Notebook HTML outputs render in a script-free sandboxed frame; PNG/JPEG/GIF outputs.
- 52: Large files read as you scroll up to 256 MB / 5,000,000 lines, highlighting up to 64 MB, Copy loaded text and Save (whole file). Binary files get a "No preview" card with Save. A file on another computer waits for "Load anyway", then reads in slices over the daemon (`remoteReadRange`, same confinement as the remote read).

## Left out
- None of the eight rows is left out. Known ceilings: HEIC/TIFF preview needs a Mac server (no decoder elsewhere; reason 2 style limit, not a row cut); a text file between 256 KB and the cap is highlighted block by block, so a string or comment spanning a block boundary is plain after the cut; files of 256 KB or less are one block, not virtualized.

## Settings added
- `fileWrap` (claude-code plugin, registry id `coding.file-wrap`): default true.

## Tests
- server/src/plugins/claude-code/fileranges.test.ts: legacy encoding detection and read-only decode.
- desktop/src/test/fileText.test.ts: line-ending restore, waveform peaks, heading slugs, shebang language.
- Registry count assertions bumped on purpose (settings-registry.test.ts), plus the claude-code settings key list.

## QA later
- Wrap on/off with line numbers and a `path:line` jump; Settings row flips the default.
- GBK and KOI8-R file: shows decoded, "Read only"; no Edit button.
- CRLF file: edit, autosave, `file` still CRLF; mixed endings unchanged elsewhere.
- Kill the server mid-edit: banner, edit kept, saved after it returns. Delete the file while open: banner.
- Markdown: Cmd+F, `[x](#heading)`, `![](./img.png)` from a sibling folder, task checkbox.
- .heic/.tiff on a Mac; mp3/wav waveform seek by mouse and keys; ipynb with HTML output.
- A 300 MB text file: scroll to the end, Copy loaded text, Save; session on another computer: Load anyway.
- Look in light, dark and glass.
