import type { IconName } from '../components/icons'

export type ThumbMode = 'image' | 'pdf' | 'text' | 'icon'
const TEXT = new Set(['md', 'txt', 'json', 'text'])

/** How a file row is pictured: its own pixels, its first page, its opening text, or a type icon. */
export const thumbMode = (kind: string | undefined): ThumbMode => (kind === 'image' ? 'image' : kind === 'pdf' ? 'pdf' : kind && TEXT.has(kind) ? 'text' : 'icon')

export const KIND_ICON: Record<string, IconName> = { image: 'image', xlsx: 'sheet', csv: 'sheet', pptx: 'slides' }
export const kindIcon = (kind: string | undefined): IconName => KIND_ICON[kind ?? ''] ?? 'file'

/** Only a real image type is handed to the <img>; anything else is left for the browser to sniff. */
export const imageType = (mediaType: string | undefined): string | undefined => (mediaType && /^image\/(png|jpeg|gif|webp)$/.test(mediaType) ? mediaType : undefined)

/** Kinds the server can picture from the original (Quick Look on macOS); elsewhere the thumb route 404s and the icon stays. */
export const hasQuickLook = (kind: string | undefined): boolean => kind === 'pdf' || kind === 'docx' || kind === 'xlsx' || kind === 'pptx'
