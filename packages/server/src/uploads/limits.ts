import type { UploadKind } from '@boathouse/protocol'

export const MB = 1_048_576
// There is no cap on how many files or bytes an owner may attach: the original is streamed to disk whole. What stays below
// protects the machine (extraction worker, zip bombs, nearly-full disk) and the model request (it never fails over size).
export const NATIVE_PDF_PAGES = 100, MAX_EXTRACT_CHARS = MB, NATIVE_TEXT_CHARS = 60_000
/** Text inlined across ALL attachments of one message; the rest is listed as attached-but-not-inlined for the Bot to open on demand. */
export const MESSAGE_TEXT_CHARS = 200_000
/** Zip bomb check: unpacked/packed ratio (not absolute size). Small expansions are harmless, so the ratio only counts past the floor. ZIP_MAX_ENTRIES is all a zip's directory can declare (a real deck with thousands of pictures is not a bomb); a caller may pass a lower one. */
export const ZIP_MAX_RATIO = 100, ZIP_RATIO_FLOOR = 64 * MB, ZIP_MAX_ENTRIES = 65_535
/** Originals above this are stored but not parsed (the whole file would have to sit in the worker's 512 MB heap): the Bot gets a note, the file stays attached. */
export const EXTRACT_READ_MAX = 100 * MB
/** The disk must keep at least this much free (or 2x the incoming upload when that is bigger). */
export const DISK_MIN_FREE = 500 * MB
/** Automatic backups copy the whole DB, so they stop below BACKUP_MIN_FREE (a full disk is worse than a stale backup); the health check warns below WARN_FREE. */
export const GB = 1024 * MB, DISK_WARN_FREE = 5 * GB, DISK_BACKUP_MIN_FREE = 2 * GB
/** A 610-page PDF takes ~11 s on an idle laptop and a cold worker several seconds more on a busy one. */
export const EXTRACT_TIMEOUT_MS = 60_000
/** Anthropic caps a request at 32 MB and base64 adds a third: native PDFs together stay under this many raw bytes, else the text goes instead. */
export const NATIVE_PDF_BYTES = 20 * MB
export const SHEET = { sheets: 20, rows: 50_000, cols: 100, textRows: 200 }
export const SLIDES = { slides: 300 }
/** Sanitized docx HTML the viewer will take (images inline as data: URIs, so this is mostly pictures). */
export const DOCX_HTML_MAX = 2 * MB
/** Real inflated bytes allowed per zip entry (declared sizes are never trusted) when parsing office packages. */
export const ZIP_ENTRY_MAX = 32 * MB, ZIP_TOTAL_MAX = 128 * MB
export const SUPPORTED_TYPES = 'PDF, DOCX, XLSX, XLS, PPTX, CSV, PNG, JPEG, GIF, WEBP, MD, TXT, JSON, source code, archives, SQLite, EPUB, fonts, audio or OpenDocument'
export const UNSUPPORTED = `That file type isn't supported. Supported: ${SUPPORTED_TYPES}.`
export const KIND_LABEL: Record<UploadKind, string> = { pdf: 'PDF', docx: 'DOCX', xlsx: 'Spreadsheet', pptx: 'Slides', csv: 'CSV', image: 'Image', text: 'Text file', other: 'File' }
/** Large files give partial text plus this note; the original is always kept whole. */
export const partialNote = (what: string) => `[Showing ${what}; the full file is attached]`
/** attachment_read: the most text one call returns, the whole-file extraction cap (chars; pages are cut at a boundary with a note), and its time budget (a 1 GB PDF is minutes, not seconds). */
export const READ_CHARS = NATIVE_TEXT_CHARS, FULL_TEXT_CHARS = 50_000_000, ON_DEMAND_TIMEOUT_MS = 600_000
/** What a stored-but-not-parsed original's text says; attachment_read parses it on demand. */
export const UNPARSED = 'no text: this file is too large to read here'
