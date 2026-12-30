# Chatting with Bots

[Guide](README.md) · Previous: [setup](setup.md) · Next: [permissions](permissions.md)

A **Bot** is an assistant with a name, a face, instructions, memory and files. Each one has one chat. The sidebar shows the Bots as faces; **+** makes a new one (it asks what the Bot is for), and right-click opens Bot settings, Start fresh, Duplicate, Export to a file, Pin, Archive and more. New Bot can also [import a Bot from a file](#copying-and-sharing-a-bot). A **crew** is several Bots in one shared room.

- **Send** with Enter, new line with Shift+Enter. Paste or drop files and images to attach them. An attached recording is turned into text on your computer for the Bot to read; open it to see the transcript.
- **While it works**, Enter steers the running reply and Alt+Enter queues a message for after it. The Stop button (or Ctrl+.) stops it.
- **Start fresh** (`/clear`) begins a new topic in the same chat. Memory and instructions stay; the history stays above.
- **Slash commands**: type `/` to see them; `/help` lists them. `/remember` saves a memory, `/plan` makes the Bot plan first, `/model` changes this chat's model.
- **Coming from another assistant**: Bot settings > Memory > **Import from another assistant** gives you a prompt to copy there and a place to paste the answer. You pick which memories to keep.
- **Mention** `@name` to bring another Bot or a crew into a chat.
- **Open anything** with Ctrl+K: Bots, sessions, old threads, files and canvases; type `>` for commands.

## Copying and sharing a Bot

Right-click a Bot for **Duplicate** and **Export to a file**. **Import from a file** is in New Bot. All three work only on your own computer, not from a paired phone.

**Duplicate**

- The copy has the same instructions, model, apps, skills, limits and look (in another color), and an empty chat. Chats, memories, files, logins and anything you allowed the first Bot to do without asking are not copied.
- Its heartbeat and routines are listed, and stay off unless you pick them. A coding routine that keeps one session starts a session of its own.
- These stay with the first Bot: webhooks, and routines that belong to a canvas, an outcome, a watch, a briefing or a coding session's own schedule.
- The copy starts at the first Bot's permission mode when that is stricter than your general one. A mode picked in one chat only is not copied. Its computer gets the same limits and host, but starts at Report only.

**Export**

- The window shows everything the file holds before you save it: instructions, role, look, model, coding engine, hours, built-in apps, skill names and scheduled routines.
- The file never holds passwords, logins, tokens, chats or memories. Text that looks like a key is replaced with a placeholder. Other private words are not found for you, so read the text first.
- MCP servers, a photo, tool limits, webhooks and coding routines are left out, and so is a value a file cannot hold, such as a very long prompt. The window names them.

**Import**

- You see the whole file first, with the full instructions and routine prompts. Nothing is created until you press Create Bot. Hidden characters are taken out, and the window says so. A file that tries to set a permission is refused.
- The new Bot starts in Ask first. Apps, the heartbeat and routines are off unless you pick them. A model that is not connected here becomes your default, and an app or skill you do not have is left out.
- Like every Bot, it can open web pages, and read your shared memory and profile, without asking. Only import a file from someone you trust.
- It cannot message or ask your other Bots, or change what they all know about you, because they would act on that with their own permissions. What it learns stays in its own memory. **Bot settings > Permissions > Message other Bots and change shared memory** turns both on (press **Advanced** if you don't see Permissions).

While that switch is off, for this or any other Bot:

- Your other Bots see only the first 24 characters of its name, and its role only if you wrote the role yourself.
- The main Bot does not route your messages to it automatically. Type `@` and its name to send it one. Another Bot can still decide to ask it something, and then reads its answer. So does a Bot whose chat or crew you bring it into.
- A Bot it suggests, once you accept the card, starts in Ask first with this switch off too, and without the apps this Bot does not have.

## Finding and reusing words

- **Jump to a question**: in a long chat, move the pointer to the right edge (or scroll up). Each short line is one of your questions; point at it to see the question and the start of the answer, click to go there. Up, Down and Enter work too. It lists the part of the chat that is loaded.
- **Use what you selected**: select words in a reply for **Quote**, **Explain**, **Shorten**, **Rewrite** and **Copy**. All but Copy put the words in the message box for you to check; nothing is sent until you send it.

## Things drawn in the chat

Bots can show more than text:

- **Cards** you can act on: email drafts, calendar events, task lists, questions.
- **Small apps**: forms, calculators, tables and charts that work in place.
- **HTML pages** drawn inside a reply, in a sandbox.
- **Canvases** and documents that open beside the chat and are kept in the [Library](library.md).

Just ask, for example "draw this as a chart I can filter".

- **Charts** answer you: point at a bar, line or slice (or use the arrow keys) for its values, and click a name in the legend to hide it. A chart can name its source and a number can show how much it changed.
- **Diagrams** open larger with a click; drag to move, Ctrl and the wheel to zoom, double-click to fit.
- **Point** on a canvas lets you click parts of the page and leave a note on each, up to 10, then send them together. Selected words on the page get an **Ask** button.
- **When a page breaks**, the card shows the error with **Ask Bot to fix**, which writes the request for you to send. The Bot is also told about errors when it makes a page.
- A button inside a page can write a message for you, but only you can send it.
