import { forDesktop } from './delivered'

/** A bigger file is copied only once Option is held: moving the mouse down the list must not fill the disk. */
const HOVER_MAX = 110 * 1024 ** 2
/** Past this a copy for each look at the file costs too much: it is saved with Save as or Download. */
export const STAGE_MAX = 1024 ** 3
/** Drag a Library file out to Finder or another app: hold Option while dragging. The copy is staged when the pointer arrives, because the OS drag has to start inside the dragstart event. */
const staged = new Map<string, number>()
export const canDragOut = (): boolean => !!window.desktop?.startDrag
export function prepareDragOut(id: string, size: number, option: boolean): void {
  if (!canDragOut() || size > (option ? STAGE_MAX : HOVER_MAX) || Date.now() - (staged.get(id) ?? 0) < 30_000) return
  staged.set(id, Date.now())
  void forDesktop(id).then((f) => window.desktop!.stageDrag(id, f.name, f.data)).catch(() => staged.delete(id))
}
/** True when the OS drag took over (the caller must not set its own drag data). */
export function startDragOut(e: { altKey: boolean; preventDefault(): void }, id: string): boolean {
  if (!e.altKey || !canDragOut()) return false
  e.preventDefault(); window.desktop!.startDrag(id)
  return true
}
