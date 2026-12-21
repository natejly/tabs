# P26 rest (feat/parity-p26-rest)

Built in this pass: terminal-files-55 (JetBrains IDEs via launcher --line/--column, Kiro, Antigravity, Devin; installed-editor detection in the picker; Mod+Shift+O chord "openeditor" in appChords.ts), composer-chat-11 (relative-path reply links under the session folder, Open file / Open diff / Preview or Open in tab / Download / Copy relative path in the link menu, draggable links, read-only panel for files outside the workspace), desktop-shell-26 (Open in editor button in the session header for the worktree, remote links), remote-devices-25 and terminal-files-56 (SSH deep links: vscode-remote family, zed ssh, JetBrains Gateway; per-machine SSH address dialog, "No SSH route" when unset, wired into the session header for sessions on another computer).

Left out: none, except Mod+O itself: terminal-files-55 uses Mod+Shift+O because Mod+O is the fullkey chord (appChords.ts); no reason number applies, it is a chord choice.
Settings added: none (editor pick and ssh addresses are per-device localStorage: tabs.editor, tabs.sshHosts).
QA later: click a reply link with a relative path and #L; right-click menu entries; PyCharm/IDEA open at line; picker lists only installed editors; session on another computer shows SSH address dialog (unverified, no remote host); Mod+Shift+O in a coding session.
Test: packages/desktop/src/test/fileLink.test.ts. Typecheck: desktop has one error, ModelSelect.tsx(45,27), in a file this PR does not touch (present on origin/build).
