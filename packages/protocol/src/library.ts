import type { LibraryItem } from './index.js'

/** The Library's filter chips, in display order. */
export const LIBRARY_CATEGORIES = ['images', 'documents', 'code', 'spreadsheets', 'media', 'other'] as const
export type LibraryCategory = (typeof LIBRARY_CATEGORIES)[number]
export const LIBRARY_CATEGORY_LABEL: Record<LibraryCategory, string> = { images: 'Images', documents: 'Documents', code: 'Code', spreadsheets: 'Spreadsheets', media: 'Audio and video', other: 'Other' }

const EXT: Record<LibraryCategory, string> = {
  images: 'png jpg jpeg gif webp svg heic avif bmp tiff ico',
  spreadsheets: 'csv tsv xlsx xls ods numbers',
  media: 'mp3 m4a wav aac flac ogg opus aiff mp4 mov m4v webm mkv avi',
  code: 'py ts tsx js jsx mjs cjs sh bash zsh go rs java kt swift c h cpp rb php sql html htm css yaml yml toml xml json ipynb',
  documents: 'md markdown txt pdf doc docx rtf odt pptx ppt key pages epub',
  other: '',
}
const BY_EXT = new Map<string, LibraryCategory>()
for (const c of LIBRARY_CATEGORIES) for (const e of EXT[c].split(' ')) if (e) BY_EXT.set(e, c)

/** Where an item sits among the chips: extension first, then media type, then the item's own kind. Canvases, docs and Google Docs/Slides are Documents; Google Sheets are Spreadsheets. */
export function libraryCategory(i: Pick<LibraryItem, 'kind' | 'title' | 'mime' | 'open'>): LibraryCategory {
  const ext = /\.([a-z0-9]+)$/i.exec(i.title)?.[1]?.toLowerCase()
  const byExt = ext && i.kind !== 'google' ? BY_EXT.get(ext) : undefined
  if (byExt) return byExt
  const mime = i.mime ?? ''
  if (mime.startsWith('image/')) return 'images'
  if (mime.startsWith('audio/') || mime.startsWith('video/')) return 'media'
  if (/spreadsheet|excel|csv/.test(mime)) return 'spreadsheets'
  if (i.open?.fileKind === 'image') return 'images'
  if (i.kind === 'code') return 'code'
  if (i.kind === 'doc' || i.kind === 'canvas' || i.kind === 'google') return 'documents'
  return 'other'
}

/** What the Library accepts as an upload (extension; the server also checks the bytes). Shared by the desktop's pre-check and the server's allow-list. */
export const LIBRARY_UPLOAD_EXTS: ReadonlySet<string> = new Set((
  'md txt csv tsv json yaml yml xml html css js mjs ts tsx jsx py rb go rs java c cc cpp h hpp swift kt sh bash sql toml ini log ' +
  'png jpg jpeg gif webp heic svg pdf docx doc rtf odt pages xlsx xls ods numbers pptx key mp3 m4a wav mp4 mov webm'
).split(' '))
const ARCHIVES = new Set('zip tar gz tgz bz2 xz 7z rar'.split(' '))
/** Per-file ceiling for a Library upload (the file is streamed to disk, never held whole). */
export const LIBRARY_UPLOAD_MAX = 1024 * 1024 * 1024
export const LIBRARY_UPLOAD_HINT = 'text and code, images (PNG, JPEG, GIF, WEBP, HEIC, SVG), PDF, Word, RTF, ODT, Pages, spreadsheets, slides, audio and video (MP3, M4A, WAV, MP4, MOV, WEBM)'
export const LIBRARY_ACCEPT = [...LIBRARY_UPLOAD_EXTS].map((e) => `.${e}`).join(',')

/** An owner-readable reason this file can't be added, else undefined. Name and size only; the server still sniffs the content. */
export function libraryUploadError(name: string, size: number): string | undefined {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''
  if (ARCHIVES.has(ext)) return `Archives (.${ext}) can't be added. Unpack it and add the files inside.`
  if (!LIBRARY_UPLOAD_EXTS.has(ext)) return `${ext ? `.${ext} files` : 'That file type'} can't be added. Supported: ${LIBRARY_UPLOAD_HINT}.`
  if (size > LIBRARY_UPLOAD_MAX) return `That file is ${(size / 1024 ** 3).toFixed(1)} GB; the limit is ${LIBRARY_UPLOAD_MAX / 1024 ** 3} GB.`
  return undefined
}
