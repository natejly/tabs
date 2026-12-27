import { useContext, type DragEvent } from 'react'
import type { FromServer } from '@boathouse/protocol'
import { absoluteIn } from '../../../shared/chipPath'
import { FileLinkCtx } from '../components/fileLinkEnv'

/** A local file dragged out of chat: the desktop starts a real file drag (Finder, another app); where it cannot (no desktop bridge, the file is on another computer) the path and its file:// address go as text. */
export function dragFileOut(e: Pick<DragEvent, 'preventDefault' | 'dataTransfer'>, file: string, local: boolean): void {
  if (local && typeof window.desktop?.startFileDrag === 'function') { e.preventDefault(); void window.desktop.startFileDrag(file).catch(() => {}); return }
  e.dataTransfer.setData('text/plain', file); e.dataTransfer.setData('text/uri-list', `file://${file.split('/').map(encodeURIComponent).join('/')}`)
}

/** Props for a tool-row file chip: drag it out as the file itself (local session) or as its path text. */
export function useFileChipDrag(file: string | undefined): { draggable?: true; onDragStart?: (e: DragEvent) => void } {
  const env = useContext(FileLinkCtx)
  const abs = file ? absoluteIn(env?.cwd, file) : undefined
  return abs ? { draggable: true, onDragStart: (e) => dragFileOut(e, abs, env?.local !== false) } : {}
}

/** A file the session holds (media the agent sent, by its address on the server; files the owner attached, as bytes): copied to a staged temp file when the pointer arrives, because the OS drag has to start inside the dragstart event. */
const staged = new Map<string, number>()
export function stageChip(key: string, name: string, from: FromServer | (() => Promise<Blob>)): void {
  if (typeof window.desktop?.stageDrag !== 'function' || Date.now() - (staged.get(key) ?? 0) < 30_000) return
  staged.set(key, Date.now())
  void (typeof from === 'function' ? from().then((b) => b.arrayBuffer()) : Promise.resolve(from)).then((data) => window.desktop.stageDrag(key, name, data)).then((ok) => { if (!ok) staged.delete(key) }).catch(() => staged.delete(key))
}
export function dragChipOut(e: Pick<DragEvent, 'preventDefault' | 'dataTransfer'>, key: string, name: string): void {
  if (staged.has(key) && typeof window.desktop?.startDrag === 'function') { e.preventDefault(); window.desktop.startDrag(key); return }
  e.dataTransfer.setData('text/plain', name) // not staged yet (or no desktop): the name, so a drop is never empty
}
