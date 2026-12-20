import { fileBytes } from './delivered'

/** Drag a Library file out to Finder or another app (T3 fileDrag): hold Option while dragging. The copy is staged when the pointer arrives, because the OS drag has to start inside the dragstart event. */
const staged = new Map<string, number>()
export const canDragOut = (): boolean => !!window.desktop?.startDrag
export function prepareDragOut(id: string): void {
  if (!canDragOut() || Date.now() - (staged.get(id) ?? 0) < 30_000) return
  staged.set(id, Date.now())
  void fileBytes(id).then((f) => window.desktop!.stageDrag(id, f.name, f.data)).catch(() => staged.delete(id))
}
/** True when the OS drag took over (the caller must not set its own drag data). */
export function startDragOut(e: { altKey: boolean; preventDefault(): void }, id: string): boolean {
  if (!e.altKey || !canDragOut()) return false
  e.preventDefault(); window.desktop!.startDrag(id)
  return true
}
