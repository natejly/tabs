import { useRef, useState, type DragEvent } from 'react'
import { hasFiles } from '../lib/drop'

/** A drop zone for files from Finder: `over` is true while a file hovers (nested children don't flicker it). The handlers go on the zone. Drops of anything but files fall through. */
export function useFileDrop(onFiles: (files: File[]) => void, enabled = true) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  const take = (e: DragEvent) => enabled && hasFiles(e.dataTransfer)
  return {
    over: over && enabled,
    handlers: {
      onDragEnter: (e: DragEvent) => { if (!take(e)) return; e.preventDefault(); depth.current++; setOver(true) },
      onDragOver: (e: DragEvent) => { if (!take(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy' },
      onDragLeave: (e: DragEvent) => { if (!take(e)) return; if (--depth.current <= 0) { depth.current = 0; setOver(false) } },
      onDrop: (e: DragEvent) => {
        if (!take(e)) return
        e.preventDefault(); e.stopPropagation()
        depth.current = 0; setOver(false)
        const files = Array.from(e.dataTransfer.files)
        if (files.length) onFiles(files)
      },
    },
  }
}
