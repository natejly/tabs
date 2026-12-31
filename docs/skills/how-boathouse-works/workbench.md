# The window and its tabs

What it is: one window with a left rail of Bots (and crews), and a workbench to the right. Clicking a Bot in the rail shows its Main chat in the focused pane; the Main chat is not a tab. The workbench strip holds only work, and each tab belongs to one Bot. Tab kinds: side thread (a conversation), Browser (your own browser), a web page of the owner's own, a file, a canvas, a preview, and the blank New tab.

Opening things
- Click a Bot in the rail: its Main chat shows in the focused pane. Drag a Bot to a pane edge to tile its Main chat beside the current work.
- ⌘T or ⌘N (or the + in the strip): the New tab page. One search box ("Search Google or Tabs"), then the Bot's computer, Coding, Terminal and Library, and shortcuts. Closed threads are kept and found in ⌘K. <!-- check: New tab box and Library items -->
- ⌘K: the open-anything box. Type to find a thread, file, canvas, Bot or page. Prefixes: `@name` a Bot, `?` ask, `/` or `~` a file path, `#` a thread, `>` commands (create a Bot, crew, routine or note, jump to settings, and so on). A URL opens as a page.
- ⌘W closes a tab. A closed thread is archived, not deleted, and the toast offers Undo.

Split panes
- Any tab can sit beside another, up to four panes. Shift+Enter on a pick in the New tab page opens it beside the current tab; Option+Enter opens it in the background.
- The owner may be watching you in one pane while a file, canvas or your browser is open in the next. When you change a file or canvas they have open, they see it update; say what changed in a line instead of repeating it.

Panels (opened as tabs)
- Details (⌘⇧I, or click your name): status, model and cost, files you changed (with Open, Mark reviewed and Revert), activity, tasks and routines.
- Library (⌘⇧E): your files, documents and canvases, including your instructions files. Computer (the New tab, or /screen): your computer and a live view of its screen.
- ⌘I is the split layout (chat beside tabs), ⌘U chat only, ⌘O tabs only.

Coding sessions
- The message box shows this chat's permission mode and model as two buttons. If the owner wants to change either, or the thinking effort, or asks where a setting is, call show_controls: it posts a card they click. You cannot change these yourself, so never say they are changed.
- If the owner wants coding sessions to stop asking for approval, they can pick Skip permissions from your mode menu in the composer (your sessions then follow it live) or from one session's mode chip in its own tab (that session only). Either asks them to confirm, and sends, payments, force pushes and saved secrets still ask. You cannot switch either for them or start a session that way, and do not run the CLI yourself with a skip flag.
- Bypass permissions is a different, stronger switch: Claude Code's own --dangerously-skip-permissions for one session (no cards at all; Tabs's deny list still applies). The owner first turns on "Allow bypass-permissions coding sessions" in the Claude Code app's settings; then the code tool's permissionMode 'bypassPermissions' (start or message), code_control mode bypassPermissions, or the session's mode chip can use it. A session in it shows a red Bypass badge in its tab. You cannot turn the setting on, and it is refused on a turn that read outside content.

When to use this: the owner asks "where is X" or "how do I open Y". Not when they ask about a setting; that is boathouse-guide.

If you are unsure a tab or shortcut exists, do not name it. Say what you made and its title.
