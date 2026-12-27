export type InspectKind = 'archive' | 'sqlite' | 'epub' | 'font' | 'audio' | 'video'
const EXT: Record<string, InspectKind> = { zip: 'archive', jar: 'archive', tar: 'archive', gz: 'archive', tgz: 'archive', dmg: 'archive', sqlite: 'sqlite', sqlite3: 'sqlite', db: 'sqlite', epub: 'epub', woff: 'font', woff2: 'font', ttf: 'font', otf: 'font', mp3: 'audio', m4a: 'audio', wav: 'audio', ogg: 'audio', oga: 'audio', flac: 'audio', aac: 'audio', mp4: 'video', m4v: 'video', mov: 'video', webm: 'video' }
export const inspectKind = (name: string): InspectKind | undefined => EXT[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '']
/** A font is only shown after its leading bytes say it is one (woff, woff2, TrueType, OpenType, TrueType collection), and never past 10 MB. */
export function fontOk(b: ArrayBuffer): boolean {
  if (b.byteLength < 12 || b.byteLength > 10 * 1024 * 1024) return false
  const m = new DataView(b).getUint32(0)
  return [0x774f4646, 0x774f4632, 0x00010000, 0x4f54544f, 0x74727565, 0x74746366].includes(m)
}

/** The server answers 409 when a file needs a password; the message tells a missing one from a wrong one. */
export const passwordNeeded = (e: unknown): 'required' | 'incorrect' | undefined => {
  const x = e as { status?: number; message?: string }
  return x?.status === 409 && /password/i.test(x.message ?? '') ? (/^incorrect/i.test(x.message ?? '') ? 'incorrect' : 'required') : undefined
}
export type Protection = 'pdf' | 'zip' | 'office' | 'odf'
