import * as pdfjs from 'pdfjs-dist'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import workerSource from 'pdfjs-dist/build/pdf.worker.min.mjs?raw'

export { pdfjs }
export type { PDFDocumentProxy }

// The worker ships inside this chunk and starts from a blob: URL (the page is file://, where module workers can't load siblings). No network, no CDN.
let workerUrl: string | undefined
export const pdfWorker = (): string => (workerUrl ??= URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' })))

/** Opens PDF bytes with the bundled worker. The bytes are copied: pdf.js transfers its input to the worker, which would detach a cached buffer. */
export function openPdf(buf: ArrayBuffer | Uint8Array): Promise<PDFDocumentProxy> {
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker()
  const copy = buf instanceof Uint8Array ? buf.slice() : new Uint8Array(buf.slice(0))
  return pdfjs.getDocument({ data: copy, isEvalSupported: false }).promise
}
