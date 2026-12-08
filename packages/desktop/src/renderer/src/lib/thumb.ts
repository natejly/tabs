import type { IconName } from '../components/icons'

export type ThumbMode = 'image' | 'pdf' | 'text' | 'icon'
const TEXT = new Set(['md', 'txt', 'json', 'text'])

/** How a file row is pictured: its own pixels, its first page, its opening text, or a type icon. */
export const thumbMode = (kind: string | undefined): ThumbMode => (kind === 'image' ? 'image' : kind === 'pdf' ? 'pdf' : kind && TEXT.has(kind) ? 'text' : 'icon')

export const KIND_ICON: Record<string, IconName> = { image: 'image', xlsx: 'sheet', csv: 'sheet', pptx: 'slides', canvas: 'canvas' }
export const kindIcon = (kind: string | undefined): IconName => KIND_ICON[kind ?? ''] ?? 'file'

/** Only a real image type is handed to the <img>; anything else is left for the browser to sniff. */
export const imageType = (mediaType: string | undefined): string | undefined => (mediaType && /^image\/(png|jpeg|gif|webp)$/.test(mediaType) ? mediaType : undefined)

/** Kinds the server can picture from the original (Quick Look on macOS); elsewhere the thumb route 404s and the icon stays. */
export const hasQuickLook = (kind: string | undefined): boolean => kind === 'pdf' || kind === 'docx' || kind === 'xlsx' || kind === 'pptx'

const EXT_LABEL: Record<string, string> = { pdf: 'PDF', docx: 'DOCX', pptx: 'Slides', xlsx: 'XLSX', doc: 'DOC', xls: 'XLS', ppt: 'Slides', rtf: 'RTF', odt: 'ODT', ods: 'ODS', odp: 'Slides', csv: 'CSV', md: 'MD', txt: 'TXT', json: 'JSON', html: 'HTML', htm: 'HTML', png: 'Image', jpg: 'Image', jpeg: 'Image', gif: 'Image', webp: 'Image' }
const extOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''

/** The compact chat card for a file or doc: type label, icon, and whether to ask the server for a first-page picture (it 404s when it cannot, and the icon stays). */
export function docCard(type: string, name: string, kind?: string): { label: string; icon: IconName; thumb: boolean } {
  if (type === 'doc') return { label: 'Doc', icon: 'file', thumb: true }
  const ext = extOf(name), known = !!EXT_LABEL[ext]
  return { label: EXT_LABEL[ext] ?? (ext ? ext.toUpperCase() : 'File'), icon: kindIcon(ext === 'csv' ? 'csv' : kind), thumb: known || (!!kind && kind !== 'other') }
}
