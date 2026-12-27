/** A drop split into folders (by their path on this computer: nothing is uploaded) and ordinary files. Read it inside the drop event: the items are gone after. */
export function splitDrop(items: ArrayLike<DataTransferItem>, pathOf: (f: File) => string): { dirs: string[]; files: File[] } {
  const dirs: string[] = [], files: File[] = []
  for (const it of Array.from(items)) {
    const f = it.getAsFile(); if (!f) continue
    if (!it.webkitGetAsEntry?.()?.isDirectory) { files.push(f); continue }
    const dir = pathOf(f); if (dir) dirs.push(dir)
  }
  return { dirs, files }
}
