# Library / files / canvases / context / tasks inventory (QA 2026-10-25)

| Status | PR | Feature | How verified |
|---|---|---|---|
| ✅ | 184 | File card: Fullscreen button, no Edit, title toggles body with chevron | e2e/pr/file-card-toggle.spec.ts |
| ✅ | 184 | Close still reachable for file cards in the Bot panel / side panel (regression fixed: Close restored via onClose) | e2e/pr/wt-files.spec.ts |
| ✅ | 184 | Markdown files editable (regression fixed: opens in split editor, no Edit button) | e2e/pr/wt-files.spec.ts, e2e/mdedit.spec.ts |
| ✅ | 187 | Context tab: bar + TOC rows, row click activates category | e2e/pr/context-toc.spec.ts (rewritten, was vacuous) |
| ✅ | 158/129 | Todo cards: plan cards, dependency names, done collapsed, cancelled hidden | e2e/pr/qa1025-library.spec.ts, src/test/planCard.test.ts, todoDag.test.ts |
| ✅ | 185 | Task events collapse to summary line | e2e/pr/task-summary-line.spec.ts |
| ✅ | 147 | Library fullscreen viewer, Esc/X close | e2e/pr/library-fullscreen.spec.ts |
| ✅ | 96/128 | Files tab simplification, previews | e2e/pr/wt-files.spec.ts, server files tests |
| ✅ | 20/121/120 | React canvases, canvas_style, dashboard | e2e/canvas.spec.ts, server canvas tests |
| ✅ | 10 | Gallery / genui cards | e2e/gallery.spec.ts |
| ✅ | 122 | Routines list alignment (Routines is a Dev mode settings page) | e2e/pagelist.spec.ts |
| ✅ | 80/123/157 | Context map / ctxtree | server context-map, ctxtree tests; e2e/pr/wt-mem-ctxtree.spec.ts |
| ✅ | 16/67/71/72/74 | RAG embeddings, memory supersede/capture/profile/UI | server retrieval, memory, optmem, ownerprofile tests |
| ✅ | 7 | Share capture ingest | server plugins/capture tests |
| ⚠️ | 128 | Real PDF thumbnails rendering | needs visual check; unit only |
| ⚠️ | 7 | Browser extension / Quick Actions | needs real browser/macOS |
