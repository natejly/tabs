import type { IconName } from '../components/icons'
import type { BotFile, FromServer } from '@boathouse/protocol'
import { api } from '../api'

/** Icon per Bot file kind (shared by the Delivered card and the Files lists). */
export const KIND_ICON: Record<string, IconName> = { image: 'image', xlsx: 'sheet', csv: 'sheet' }

/** The row has no text, though the file is not empty: only the Bot's folder holds it (a zip or a video written there, a file too big to read). */
const folderOnly = (f: BotFile): boolean => !f.blobId && !f.text && !!f.size

/** The original bytes of a Bot file: from the server for binary kinds and for a file only the folder holds (its empty text is not the file), else the text. */
export async function fileBytes(id: string): Promise<{ name: string; data: ArrayBuffer }> {
  const f = await api.file(id)
  if (f.blobId || folderOnly(f)) return { name: f.name, data: await api.bytes(`/api/files/${id}/blob`) }
  const t = new TextEncoder().encode(f.text)
  return { name: f.name, data: t.buffer.slice(t.byteOffset, t.byteOffset + t.byteLength) as ArrayBuffer }
}

/** The same without holding the file in memory: for one that is only passed on. */
export async function fileBlob(id: string): Promise<{ name: string; blob: Blob }> {
  const f = await api.file(id)
  return { name: f.name, blob: f.blobId || folderOnly(f) ? await api.blob(`/api/files/${id}/blob`) : new Blob([f.text]) }
}

function browserDownload(name: string, data: Blob): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(data)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

/** What the desktop needs to write the file: its address on the server, streamed to disk at any size, or the text itself. */
export async function forDesktop(id: string): Promise<{ name: string; data: ArrayBuffer | FromServer }> {
  const f = await api.file(id)
  return f.blobId || folderOnly(f) ? { name: f.name, data: { path: `/api/files/${id}/blob` } } : fileBytes(id)
}

/** Save as…: the Electron save dialog (the owner picks the path); a plain download in a browser. */
export async function saveAs(id: string): Promise<boolean> {
  if (window.desktop?.saveDelivered) { const { name, data } = await forDesktop(id); return window.desktop.saveDelivered(id, name, data) }
  const { name, blob } = await fileBlob(id)
  return browserDownload(name, blob), true
}
/** Reveal: show the saved copy in Finder; the first time, the app writes a copy under its own folder (a file only the Bot's folder holds is shown there instead, whatever its size). Browsers have no Finder, so they download. */
export async function reveal(id: string): Promise<boolean> {
  if (!window.desktop?.revealDelivered) return saveAs(id)
  if (await window.desktop.revealDelivered(id, '')) return true
  const at = folderOnly(await api.file(id)) ? (await api.fileLocation(id)).file : undefined
  if (at && await window.desktop.revealPath(at)) return true // false when the server runs on another computer
  const { name, data } = await forDesktop(id)
  return window.desktop.revealDelivered(id, name, data)
}
