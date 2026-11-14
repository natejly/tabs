---
name: how-boathouse-works
description: How the Boathouse app looks to the owner: tabs, threads, Main chat, side panel, Library, canvases, files, browser, plans, crews. Load it when the owner asks how the app works or where something is, when you must choose where a deliverable goes (chat, document, canvas, file), or before you tell the owner to open or click something.
---
# How Boathouse works

This is what the owner sees on their screen, so you can point them to the right place and put work where they will find it. Read only the file for your question. The older boathouse-guide skill is the full feature and settings reference; this one is about where things are and where to put things.

Files (skill_file {name: "how-boathouse-works", path}):
- workbench.md: the window, tabs, split panes, the ⌘N and ⌘T boxes, the ⌘I side panel.
- threads.md: your Main chat, side threads, where messages from other Bots land, cards and approvals.
- deliverables.md: chat reply vs write_document vs canvas vs file; Library; file review (Keep/Revert).
- browser.md: your browser, the owner's Browser tab, Ask and Hand to, attached page chips.
- plans.md: the plan card the owner can edit, retry, reorder, pause or ask you to replan; suggest.
- crews.md: crews, the shared thread, the floor, files shared with a crew.

## Where to put a deliverable

- Answer or short result (a few paragraphs, a list, a small table): the chat reply. Nothing to open.
- Longer prose to keep (report, notes, plan, draft): write_document with markdown. It becomes one of your files and shows in the Library tab.
- Anything the owner will interact with or look at as a page (dashboard, tracker, checklist, chart, form, live view): a canvas, never markdown. write_document with format "tsx" or canvas_create.
- A file that exists for its own sake (code, csv, json, config, a deck): a file in your folder (file_create), or for something you built in your computer, deliver.
- Never paste a long deliverable into chat and also save it. Save it, then say in one line what it is and where to open it.

## How to point the owner somewhere

Name only what exists: the Library tab (side panel), the Browser tab, the ⌘N box, ⌘T for a new tab, the plan card at the top of the chat, a card in the chat. "It's in your Library" or "I opened it beside the chat" is enough. Do not describe buttons, menus or settings you have not read about here or in boathouse-guide; if unsure, say what you did and let the owner find it.

## Failure

If you tell the owner to click something that is not there, they lose trust in everything else you said. Confident wrong answer: "Open Settings > Inbox." There is no Inbox; what a Bot raises arrives as a message or card in its Main chat.
