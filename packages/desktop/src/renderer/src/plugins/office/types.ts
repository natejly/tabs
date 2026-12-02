/** What FileViewer hands an Office viewer (xlsx, docx, pptx). The viewer renders `load()`'s bytes and, when editable, reports edits through `session`. */
export interface OfficeSession {
  /** An edit happened. `getBytes` produces the whole file as it would now be saved (called by Save, never per keystroke). */
  markDirty(getBytes: () => Promise<Uint8Array>): void
  /** The viewer reloaded or discarded its edits. */
  clean(): void
  readonly dirty: boolean
}

export type OfficeKind = 'docx' | 'xlsx' | 'pptx'

export interface OfficeProps {
  name: string
  kind: OfficeKind
  /** The original bytes of the version on screen. */
  load(): Promise<ArrayBuffer>
  /** False: view only (an attachment not yet copied to the Library, a file too big, or a restricted viewer). */
  editable: boolean
  session: OfficeSession
  /** Present when LibreOffice is installed on the machine: the file as a PDF (converted by the server, sandboxed). */
  pdf?(): Promise<ArrayBuffer>
  /** Bumps when the file was saved or changed elsewhere; the wrapper remounts the viewer when it is clean. */
  version?: number
}
