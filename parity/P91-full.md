# P91 Annotation extras: live style tweaks and voice notes (full pass)

Branch feat/parity-p91 (no earlier PR). Deps P123 (#1688) and P62 (#1589) are merged.

## Built in this pass
- browser-preview-38, live style tweaks: a Style button in the annotation bar (shown once elements are selected) opens a panel that edits the selected elements on the page: font, size, weight, line height, text/background/border colour, opacity, radius, border width, width and height (with a keep-in-proportion switch), padding, margin, gap. Each edit is applied inline through a checked main-process call (`webStyle`, allow-listed property, value shape-checked, no url() or extra declarations) and recorded as property, previous value, new value, one entry per element and property. The list rides on the annotation (`styles`) and is written into the attachment file as "Style change on <selector>: <prop> was <old>, now <new>". Cancel or Esc puts the page back; Attach keeps the edits on the page.
- browser-preview-39, voice in annotations: the comment box has the Voice plugin's mic button, honours the dictation shortcut (Cmd+D / Ctrl+D), shows the "Listening" line with rolling words, Esc discards the recording first, words are inserted at the caret and never sent.

## Left out
- None.

## Settings added
- None (uses the existing Voice settings from P123).

## QA later
- Real Browser tab: pick an element, Style, change each property; page updates live; Attach and read the attachment (attachment_read) for the change lines; Cancel restores the page. Check a page that re-renders (React) and a width/height lock.
- Mic in the comment box with a local model and with an OpenAI key; Esc while recording discards without closing the editor; Esc with a Select list open closes only the list.
- Panel look with Liquid Glass on and off; panel scrolls without scrolling the page.
