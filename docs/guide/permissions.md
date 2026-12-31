# Permission cards and modes

[Guide](README.md) · Previous: [chatting](chat.md) · Next: [connections](connections.md)

When a Bot wants to do something sensitive it puts a **card** in the chat saying what will happen. You can:

- **Approve** (Ctrl+Enter), sometimes after editing it (an email or event): **Approve with changes**.
- **Not now** (Esc) to refuse.
- **Allow for this chat**, or, under **More**, **Always allow** or make a rule.
- **Change permissions** to open that Bot's Permissions. The card keeps waiting.

Ctrl+Shift+A jumps to the card that is waiting. Typing "yes" in the chat never approves anything; replying skips the card and tells the Bot what you said. Some cards need Touch ID on a Mac.

## Modes

Pick one from the mode button in the message box, which always says what this chat uses, or cycle with Ctrl+Shift+M. You can also ask the Bot for a card with the choices. That changes this chat only. To change a Bot's mode for this chat and every new one, open **Bot settings > Permissions** (press **Advanced** if you don't see it). The default for every Bot is in **Settings > Safety**.

| Mode | What happens |
| --- | --- |
| Ask first | Asks before every write or send. |
| Auto (review, then act) | A second model checks writes and sends. |
| Act on its own | Runs without asking, except sending as you, payments, force pushes and saved secrets. |

**Plan first** (`/plan`) can be added to any mode: the Bot proposes a plan and waits.

## Allowing everything, and what it risks

- **Skip permissions**, in the mode menu, turns off the cards in that chat, including the Bot's routines, tasks and work between Bots. The Bot can write and delete files, run commands, force push and use your accounts without asking. Sending as you, payments and saved secrets still ask. It stays on until you turn it off.
- For coding sessions, **Full access** is chosen per session, or as the default for new sessions under **Settings > Sessions > Permissions**. Blocked actions stay blocked.

The risk is that a mistake, or instructions hidden in a web page or email the Bot read, is acted on with nobody looking. Use it in a folder you can restore, and keep [backups](cloud-sync.md) on.

## Stop and limits

**Settings > Safety** has **Stop all** (halts every Bot, denies waiting cards, pauses routines), the list of things to always ask about, trusted sites, and per-area settings. Tabs has no spending limits: **Settings > Usage** shows what was spent.
