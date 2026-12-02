/** Pure parts of the composer's window-wide file drop and failed-upload chips (no DOM needed to test). */
export interface DropLike { defaultPrevented: boolean; dataTransfer: { types: readonly string[]; files: ArrayLike<File> } | null }

/** Only real files, and only when no nested zone already took the drop. A dropped link or text is left alone. */
export const dropFiles = (e: DropLike): File[] | null =>
  !e.defaultPrevented && e.dataTransfer?.types.includes('Files') ? [...Array.from(e.dataTransfer.files)] : null

/** A file dragged out of the Files tree (not a Finder file). */
export const hasLibraryDrag = (e: DropLike): boolean => !e.defaultPrevented && !!e.dataTransfer?.types.includes('application/x-boathouse-file')

export interface Chip { ref?: unknown; error?: string }
export const chipState = (docs: readonly Chip[]) => {
  const uploading = docs.some((d) => !d.ref && !d.error)
  const failed = docs.some((d) => d.error)
  return { uploading, failed, canSend: !uploading && !failed }
}
/** Retry clears the error and restarts progress; every other chip is untouched. */
export const retrying = <T extends Chip & { key: string; progress: number }>(docs: readonly T[], key: string): T[] =>
  docs.map((d) => (d.key === key && d.error ? { ...d, error: undefined, progress: 0 } : d))

/** Where a drop or the Upload button sends files, given the Library's selection: a Bot, ask which, or nowhere (Deleted agents). */
export type UploadTarget = { kind: 'bot'; id: string } | { kind: 'ask' } | { kind: 'none' }
export function uploadTarget(selected: string, bots: readonly { id: string }[]): UploadTarget {
  if (selected === 'deleted') return { kind: 'none' }
  if (selected === 'all') return bots.length === 1 ? { kind: 'bot', id: bots[0]!.id } : bots.length ? { kind: 'ask' } : { kind: 'none' }
  return bots.some((b) => b.id === selected) ? { kind: 'bot', id: selected } : { kind: 'none' }
}
/** Only real files count (a dragged link or text does not light the drop zone). */
export const hasFiles = (dt: { types: readonly string[] } | null | undefined): boolean => !!dt?.types.includes('Files')

