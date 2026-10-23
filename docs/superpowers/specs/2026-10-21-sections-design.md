# Sections

Status: design, 2026-10-21. Owner-approved scope: **B, a section is a folder with shared context.** It builds on the icon rail (`components/Sidebar.tsx`), Bot files (`files` plugin, from the swarm), plugin hooks, and the Boathouse chat context menu (Pin, Move to, Mark as unread, Copy ID, Hide from sidebar).

## Why

The owner wants project-like organization in the rail:

- named sections holding Bots and group chats;
- pin, reorder, rename and the other actions from a right-click menu;
- shared project context, so every Bot and group chat in a section knows the same brief and docs.

The header's New chat and Edit buttons move into the right-click menu.

## Goals

### Model

- A section is `{id, name, color, order, collapsed, instructions: string (≤ 8k chars), createdAt}`.
  - The data lives in a `sections` plugin with `collections: ['sections']`. Rail order and pins are stored in that plugin too.
- Each Bot and room gets `sectionId?: string`. A Bot or room is in at most one section. There is no nesting.
- Rail order: one ordered list of ids mixing ungrouped Bots, rooms and sections, plus each section's own member order.
- Pins: an ordered list of Bot/room ids shown at the top of the rail, above the divider.
- `hidden: boolean` per Bot/room ("Hide from sidebar"). Hidden items are still reachable through ⌘K.
- Unread: `markedUnread: boolean` per Bot/room, cleared when it's opened. The existing unread dot shows it.

### Shared context

- **Section instructions.** The sections plugin's `context` hook adds a block when the Bot or room has a section with non-empty instructions:

  ```
  Section "<name>":
  <instructions>
  ```

  It is its own block after the persona, so editing a section only invalidates that block.
- **Section files.** The `files` plugin gains `owner: {kind: 'agent' | 'section', id}`.
  - A Bot sees its own files plus its section's files. Both are listed in the same files context block, with section files marked "(section)".
  - Small-file inlining uses the same 20k-token budget across both: Bot files first, then section files.
  - The `file_*` tools work on both kinds. `file_create` takes an optional `scope: 'bot' | 'section'` (default `bot`).
  - Moving a Bot out of a section removes the section files from its context. Nothing is copied.
- **Group chats** created in a section get `sectionId`, so each member sees the section context on its turn there.
  - A group chat member that belongs to a different section still sees this chat's section context, because context follows the conversation, not the Bot. When the Bot's own section differs, it sees only the chat's section.

### Rail UI (icon-only, Discord-folder style)

- **Collapsed section:** one 48px rounded tile with a 2×2 grid of its first four members' Pebbles, plus the section color as a subtle background tint. The tooltip is the section name and member count.
- **Expanded section:** members stack under the tile inside a tinted rounded container. Click the tile to toggle.
- **Pinned items** come first, then the divider, then ordered items.
- **Drag and drop:**
  - drag to reorder;
  - drop a Bot onto another ungrouped Bot to create a section "New section" holding both, with the name field focused in a small inline popover;
  - drop into or out of a section;
  - drop onto the pinned area to pin.
  - Keyboard: Alt+↑/↓ moves the focused item.
- **Right-click a Bot or group chat** (custom menu matching the screenshot style, not native):
  - Pin / Unpin
  - Move to ▸ (sections list, "New section…", "Remove from section")
  - New chat
  - Edit (Bot settings)
  - Mark as unread
  - Copy ID
  - Hide from sidebar
- **Right-click a section:**
  - Rename
  - Color ▸ (six token colors)
  - Section settings…
  - New group chat here
  - New Bot here
  - Ungroup (members return to the rail in place)
  - Delete section. This needs a two-step confirm. Section files are deleted with it, and the confirm says how many.
- **Header:** remove the New chat and Edit buttons. The details-pane toggle stays. ⌘N (new chat) and an Edit item in ⌘K stay.

### Section settings

A modal opened from the section menu, with:

- name and color;
- instructions in a plain textarea with a character counter;
- files, using the same list, upload and edit as Bot files;
- a members list with Remove buttons.

## API (plugin routes)

- `GET /api/sections` returns sections, rail order, pins and hidden.
- `POST /api/sections` creates one; `PATCH /api/sections/:id` and `DELETE /api/sections/:id` edit and delete.
- `PUT /api/sections/layout` saves the rail order, pins, section member order and membership in one call. It is validated, and unknown ids are rejected.
- `PATCH /api/agents/:id {sectionId, hidden, markedUnread}` uses the existing agent patch, extended.
- A `sections` SSE event (a new typed channel in protocol) keeps several windows in sync.

## Non-goals

- A Bot in several sections, nested sections, and memory per section.
- Sharing sections with other people.
- Section-level Apps or tool policies.
- "Replace with different Bot", from the Boathouse menu. It doesn't fit, since a Bot owns its chats here.

## Constraints

- Everything server-side goes through plugin hooks, and the cleanliness test passes.
- A context block changes only when its own section, or the instructions or files it lists, change.
- Drag and drop works with the mouse, and the menu and Alt+arrows give keyboard alternatives.
- `prefers-reduced-motion` is respected.
- No new dependencies: HTML5 drag-and-drop or pointer events.
- Every commit carries the Co-Authored-By trailer.

## Depends on

The swarm's `files` stream must be merged first, because section files extend its storage and context block.
