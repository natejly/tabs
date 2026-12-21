# Verified: Terminal, files, viewers, open in editor (2026-12-19)
Checked = I read the cited Tabs code myself (Y) or relied on the mapper plus spot greps (n). Terminal view and scripts are Dev-mode gated (CodeSessionTab.tsx hasView/viewAllowed); applies to rows 01-26. No open PR touches this area.

| id | name | final status | checked | note |
|---|---|---|---|---|
| 01 | Integrated host terminals | have | Y | shell.ts; Dev-mode gated |
| 02 | Terminal drawer | have | Y | dock.ts DOCK_MIN 120, localStorage |
| 03 | Multiple terminals | partial | Y | PER_SESSION 4, TOTAL 12; no shortcuts (keys.ts only dock/terminal) |
| 04 | Split terminals | missing | n | |
| 05 | Terminal as panel/pop-out | have | Y | views.tsx, TerminalTab |
| 06 | Persistent scrollback | partial | Y | SHELL_CAP 512 KiB memory |
| 07 | Shell selection | have | n | |
| 08 | Terminal emulator | have | Y | xterm fit/unicode11/webgl |
| 09 | Theme/font | partial | Y | no font size in TermView |
| 10 | Copy/paste | have | Y | termKeys.ts |
| 11 | Context menu | missing | Y | no contextmenu in coding/ or Terminal.tsx |
| 12 | Add output to chat | partial | n | |
| 13 | Scrollback nav | have | Y | scrollback 5000 |
| 14 | Find in terminal | missing | Y | no SearchAddon, not in package.json |
| 15 | Prompt shortcuts | missing | Y | |
| 16 | Clickable URLs | missing | Y | no WebLinks addon |
| 17 | Clickable paths | missing | Y | |
| 18 | BROWSER script | not_applicable | n | |
| 19 | Process detection | partial | n | |
| 20 | Closing terminals | partial | n | |
| 21 | Terminals and settle | not_applicable (was partial) | Y | Tabs has no settle lifecycle; reaping exists |
| 22 | Shared terminals | partial | n | home-device-only is deliberate |
| 23 | Project scripts | partial | Y | Details.tsx scripts only in devMode |
| 24 | Provider env | not_applicable | n | |
| 25 | Restore worktree | missing | n | |
| 26 | Accessibility | missing | Y | no screenReaderMode |
| 27 | Files tree | partial | Y | open Set is component state, not persisted |
| 28 | Tree search | partial | Y | only Refresh and Show ignored |
| 29 | Tree context menu | partial | Y | none in Files.tsx |
| 30 | Drag files | missing | n | |
| 31 | Quick open | partial | Y | no palette; Cmd+O is the Files view key (keys.ts) |
| 32 | Content search | missing | Y | nothing in renderer/server |
| 33 | File tabs | partial | Y | Files.tsx single preview; "Open as page" is HTML only |
| 34 | Breadcrumbs | missing | Y | |
| 35 | Source viewer | partial | Y | |
| 36 | Editing | partial | Y | explicit save, 409 stale guard |
| 37 | Quote selected lines | partial | n | CodeSurface AskChange is Library only |
| 38 | Markdown preview | partial | Y | Files.tsx uses Code only |
| 39 | HTML preview | have | Y | |
| 40 | CSV table | have | n | |
| 41 | Mermaid file | missing | n | |
| 42 | Image preview | partial | n | |
| 43 | Audio/video | partial | Y | FileViewer 'other' -> No preview; QuickLook has players |
| 44 | PDF | have | n | |
| 45 | Office | have | n | |
| 46-51 | Encrypted, EPUB, ipynb, archive, sqlite, font | missing | n | niche |
| 52 | Large/binary | partial | Y | |
| 53 | Download | have | n | |
| 54 | Attachment previews | have | n | |
| 55 | Open in editor | partial | Y | main passes editor arg (ipc.ts); Files.tsx, CodeTab.tsx, docs EditorLinks.tsx "Open in VS Code"; no picker; Cmd+O taken |
| 56 | SSH editor links | missing | n | verify fake_only (was needs_account) |
| 57 | Reveal | have | n | |
| 58 | File RPC | have | Y | |
| 59 | Index/ignore | partial | n | |
| 60 | Multi-repo | missing | n | |
| 61, 62 | worktree layout, containment | not_applicable | n | |
