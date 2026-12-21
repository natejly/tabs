## A34 rest: open in editor from the coding diff (ui-coding-stage-13)

A34 built copy path, wrap and ignore-whitespace but not open in editor, because CodeDiff did not get the session cwd.

What changed (packages/desktop/src/renderer/src/plugins/claude-code):
- CodeDiff reads the session once (`codeApi.session(id)`, only when the desktop bridge `openInEditor` exists) and shares its cwd through a small context.
- Each file row in the diff gets an "Open in editor" icon button next to Copy path. It reuses P26's `openIn` (editorPref.ts), so the editor the owner picked elsewhere (Files, Computer tab) is used. It opens `cwd/path` at the first added line (`firstChangedLine` in diffModel.ts). Deleted files have no button.
- Unit test: diffModel.test.ts, first added line / none.

QA should check: in a diff for a real session, the button opens the right file at the right line in the chosen editor; absent in the browser (no desktop bridge); absent for deleted files; works in Turn and Commit views too (shared FileDiff).

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
