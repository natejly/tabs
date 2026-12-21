# P06 Chat settings (second pass, feat/parity-p06-rest)

First pass: #1604 (send shortcut, failures-only filter, paragraph streaming, large paste). This pass builds the rest.

## Built
- composer-chat-29: 120,000-character cap with inline validation under the box and a disabled Send; a paste that would pass the cap becomes a text attachment even with the large-paste switch off.
- composer-chat-03 / settings-misc-22 (tool calls): `toolCallFilter` gains Zen (tool calls hidden, only the last reply of each turn stays; Bot chats and coding sessions). Failures-only now also applies to coding sessions. Hidden tool calls make the status line say "Thinking".
- composer-chat-46: Up/Down in an empty box walks earlier prompts of this chat, back to the draft.
- composer-chat-53: typing or pasting while focus is on the transcript goes to the composer; digits stay with an open question.
- composer-chat-31 (folder-path drop from the backlog text): dropping a folder or Attach > Folder... inserts its path (local server only).
- composer-chat-45: effort step keys Ctrl+Shift+, and Ctrl+Shift+. (model picker, mode and plan keys already existed); listed in the shortcuts sheet.
- composer-chat-51: coding-session "Compact" chip (Claude, idle 5 min or sleeping, 20k+ tokens); Send becomes compact then send.
- composer-chat-52: composer banner stack (priority order, N more, dismiss): no provider, model disconnected, messages held while offline.
- settings-misc-22: follow-ups steer/queue default, resize images (2000 px vs originals up to 10 MB), skills in the slash menu, open chats at your last message.

## Left out
- composer-chat-45 fast mode, host/workspace/branch controls and the narrow-width "More" menu: reason 4, fast mode has no Tabs provider concept (no fastMode in protocol); host/branch controls belong to coding packages (P10).
- settings-misc-22 rich text: reason 4, P111 owns it and has no PR.
- settings-misc-22 subagents/side chats open in panel or main view: Tabs has no separate subagent or side-chat view to choose between (/btw is inline, subagents show in Details and inline cards).
- composer-chat-05 per-project override and T3's paragraph default: Tabs has no per-project text-generation scope; default stays `full` (owner call from #1604).

## Settings added (server defaults)
toolCallFilter now all | failures | zen (default all); followUpDefault steer; resizeImages true; slashSkills true; openAtLastMessage false.

## QA later
Zen in a Bot chat and a coding tab; ArrowUp history with slash popup and queued edit; typing on the transcript with a question open; folder drop and Folder...; Compact chip on an idle long Claude session; banners with no provider; Enter while busy with Queue; images with resize off; open at last message.
