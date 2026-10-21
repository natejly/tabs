declare module '*?raw' { const text: string; export default text }
declare module '*.css'
declare module '@novnc/novnc/lib/rfb.js' {
  /** The slice of noVNC's RFB this app uses. */
  export default class RFB extends EventTarget {
    constructor(target: HTMLElement, urlOrChannel: string, options?: { wsProtocols?: string[] })
    viewOnly: boolean
    scaleViewport: boolean
    clipViewport: boolean
    showDotCursor: boolean
    focusOnClick: boolean
    qualityLevel: number
    compressionLevel: number
    disconnect(): void
  }
}
