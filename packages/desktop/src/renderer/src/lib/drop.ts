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
