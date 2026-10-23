import type { IconName } from '../components/icons'
import { api } from '../api'

/** Icon per Bot file kind (shared by the Delivered card and the Files lists). */
export const KIND_ICON: Record<string, IconName> = { image: 'image', xlsx: 'sheet', csv: 'sheet' }

/** The original bytes of a Bot file: the blob for binary kinds, the text for the rest. */
export async function fileBytes(id: string): Promise<{ name: string; data: ArrayBuffer }> {
  const f = await api.file(id)
  if (f.blobId) return { name: f.name, data: await api.bytes(`/api/files/${id}/blob`) }
  const t = new TextEncoder().encode(f.text)
  return { name: f.name, data: t.buffer.slice(t.byteOffset, t.byteOffset + t.byteLength) as ArrayBuffer }
}

function browserDownload(name: string, data: ArrayBuffer): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([data]))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

/** Save as…: the Electron save dialog (the owner picks the path); a plain download in a browser. */
export async function saveAs(id: string): Promise<boolean> {
  const { name, data } = await fileBytes(id)
  return window.desktop?.saveDelivered ? window.desktop.saveDelivered(id, name, data) : (browserDownload(name, data), true)
}
/** Reveal: show the saved copy in Finder; the first time, the app writes a copy under its own folder. Browsers have no Finder, so they download. */
export async function reveal(id: string): Promise<boolean> {
  if (!window.desktop?.revealDelivered) return saveAs(id)
  if (await window.desktop.revealDelivered(id, '')) return true
  const { name, data } = await fileBytes(id)
  return window.desktop.revealDelivered(id, name, data)
}
