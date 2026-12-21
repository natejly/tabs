## P31 Files tree, second pass (rows terminal-files-27, -28, -29, -30, -34)

First pass (#1547) built expansion memory, flattening, icons, resize, search, expand/collapse all, base context menu, drag to composer, breadcrumbs. This pass adds what it left out:
- 29: context menu gains Open with (submenu from the shared editor list), Open (default app, data files only: documents, images, media, plain data; never scripts or apps), Open preview (Markdown), Copy mention, Download (new server route `GET .../file/download`, same confinement as raw reads, always an attachment, owner only, same computer only).
- 30: Option-drag a file row (or search hit) starts a native OS drag to Finder or another app (`desktop:startFileDrag`, existing absolute files only, desktop and pop-out channel).
- 34: each breadcrumb has a dropdown listing the entries beside it, to jump to a sibling or folder.
- 27: tree column can be hidden (header button, "Show file tree" button back).
- 28: Cmd/Ctrl+F in the Files view focuses the search field; Escape clears it.

Left out:
- 34 host folders outside the workspace: reason 5, the tree routes are confined to the session worktree; opening arbitrary host paths read-only needs its own allowlist design and was not spiked.
- 30 multi-row drag and dragging chat file chips/links out: reason 5-adjacent, the tree has no multi-select and chat chips are another surface (not spiked); single-row drag works.

Settings added: none.

QA later: Option-drag a row into Finder; Open (default app) on a PDF and refusal on a .command; Download a binary file; Open with submenu; breadcrumb dropdowns; hide/show tree and Cmd+F; Open preview on a .md file.

Checks: desktop typecheck only ModelSelect.tsx(45,27) (on origin/build); server only cli-chat/client.test.ts errors (on origin/build); openInEditor and filesTree tests pass.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
