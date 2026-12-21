# P113 Attachment preview and extra file viewers: rest pass (branch feat/parity-p113-rest)

First pass was PR #1588 (archive, SQLite, EPUB, font, audio viewers). This pass builds what it left out.

## Rows built in this pass
- composer-chat-33: draft chips open a preview (click the chip icon once uploaded; sent chips already opened); highlighted code and JSON; Markdown, HTML (script-less sandboxed frame) and CSV/TSV with rendered or raw toggle; "Load anyway" reads the whole original past the part the server keeps as text; ZIP and other archives, SQLite, EPUB, fonts, audio, DMG and OpenDocument can now be attached (new upload kind `other`, source code, html and tsv attach as text); encrypted PDF, ZIP, Office and OpenDocument files upload and prompt for a password in the viewer.
- terminal-files-46: password prompt (Unlock form, wrong-password retry) for PDF (pdf.js, client), ZIP (ZipCrypto and WinZip AES, server), Office agile and standard encryption (server, decrypted package opens read-only in the Office viewer), OpenDocument ODF 1.2 AES (server; shown as text). Passwords travel only in POST bodies and are never stored.
- terminal-files-47: EPUB reader gains chapter titles from the book's table of contents, pictures, audio, video and caption tracks from inside the book (data URLs, size capped), A-/A+ reading size, and Read aloud (system voice, paragraph by paragraph).
- terminal-files-49: DMG listing (UDIF raw, zlib and ADC chunks, HFS+ volumes, ranged reads so large images are not held whole) with in-place text and image open; archives list through the same bar.

## Rows still left out
- terminal-files-49 (APFS volumes inside a DMG, bzip2 and LZFSE chunks): reason 2, Node 22 has no bzip2 or LZFSE decoder and APFS has no public parser; T3 Code lists the same cases as unsupported (disk-image-apfs, disk-image-compression-unsupported). The viewer says so in words.
- terminal-files-46 (OpenDocument Blowfish-CFB legacy encryption): reason 2, Node's OpenSSL 3 build has no Blowfish; T3 also supports only the AES variant.
- terminal-files-47 (EPUB read-along word highlighting): reason 2, speechSynthesis boundary events are not delivered reliably by Electron; Read aloud plays without highlighting.

## Settings added
None.

## QA later
- Attach .zip, .tar.gz, .sqlite, .epub, .ttf, .mp3, .dmg, .py, .html, .tsv from the composer; click the draft chip; send; open the sent chip.
- Open password-protected PDF, ZIP (zip -P and AES), docx/xlsx/pptx (Office encryption), odt (AES): wrong password shows "Incorrect password", right one opens.
- A .md/.html/.csv attachment toggles Rendered/Source; a text file over 80k characters offers Load anyway.
- EPUB with pictures and audio; A-/A+; Read aloud.
- A real DMG from the Mac (HFS+ and UDZO); an APFS DMG says it cannot be listed.
- Light, dark and glass looks of the Unlock form and the preview bar.

## Tests changed on purpose
- `uploads/edge.test.ts` and desktop `uploads.edge.test.ts`: html, source code and archives are supported now.
- `files/upload.edge.test.ts`: an encrypted PDF is no longer refused; it uploads and the viewer asks for the password.

## Notes
Code is written fresh from the formats (MS-OFFCRYPTO, ODF 1.2, UDIF, HFS+, WinZip AES) and T3's behaviour; no T3 code copied, so no new notice. Decrypted Office files open in the editor view with nothing to save back to.
