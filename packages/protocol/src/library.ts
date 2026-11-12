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
