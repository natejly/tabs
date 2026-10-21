import type { UploadKind } from '@grokbot/protocol'

export const MB = 1_048_576
/** Max original bytes per kind. */
export const LIMITS: Record<UploadKind, number> = { pdf: 32 * MB, docx: 10 * MB, xlsx: 10 * MB, csv: MB, image: 5 * MB, text: MB }
export const MAX_ATTACHMENTS = 10, MAX_REQUEST_BYTES = 40 * MB, BOT_BLOB_BUDGET = 200 * MB
export const NATIVE_PDF_PAGES = 100, MAX_EXTRACT_CHARS = MB, NATIVE_TEXT_CHARS = 60_000
export const ZIP_MAX_BYTES = 100 * MB, ZIP_MAX_ENTRIES = 2000
/** A 610-page PDF takes ~11 s on an idle laptop and a cold worker several seconds more on a busy one. */
export const EXTRACT_TIMEOUT_MS = 60_000
/** Anthropic caps a request at 32 MB and base64 adds a third: native PDFs together stay under this many raw bytes, else the text goes instead. */
export const NATIVE_PDF_BYTES = 20 * MB
export const SHEET = { sheets: 20, rows: 50_000, cols: 100, textRows: 200 }
export const SUPPORTED_TYPES = 'PDF, DOCX, XLSX, XLS, CSV, PNG, JPEG, GIF, WEBP, MD, TXT or JSON'
export const UNSUPPORTED = `That file type isn't supported. Supported: ${SUPPORTED_TYPES}.`
export const KIND_LABEL: Record<UploadKind, string> = { pdf: 'PDF', docx: 'DOCX', xlsx: 'Spreadsheet', csv: 'CSV', image: 'Image', text: 'Text file' }
