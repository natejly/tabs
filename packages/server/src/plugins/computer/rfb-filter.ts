/**
 * Server-side filter for the owner's RFB stream (client to x11vnc). View-only is enforced here, not in the browser:
 * KeyEvent (4), PointerEvent (5) and ClientCutText (6) are dropped unless `allowInput()` is true when the message completes.
 * It first passes the 12-byte ProtocolVersion, the 1-byte security choice (only None, which `x11vnc -nopw` offers) and the
 * 1-byte ClientInit, then parses messages. Anything it does not understand closes the stream (fail closed).
 */
const MAX_ENCODINGS = 1024
const MAX_CUT_TEXT = 1 << 20

export interface FilterResult { forward: Buffer[]; close?: string }

export class RfbClientFilter {
  private buf: Buffer = Buffer.alloc(0)
  private phase: 'version' | 'security' | 'init' | 'msg' = 'version'
  private dead = false
  constructor(private allowInput: () => boolean) {}

  push(chunk: Buffer): FilterResult {
    const forward: Buffer[] = []
    if (this.dead) return { forward, close: 'closed' }
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk
    const stop = (why: string): FilterResult => ((this.dead = true), { forward, close: why })
    for (;;) {
      const b = this.buf
      if (this.phase === 'version') {
        if (b.length < 12) break
        // Only 3.8, the version the server greets with: 3.3 has no security-type byte from the client, which would shift every later message by one.
        if (b.subarray(0, 12).toString('latin1') !== 'RFB 003.008\n') return stop('bad RFB version')
        forward.push(b.subarray(0, 12)); this.buf = b.subarray(12); this.phase = 'security'
      } else if (this.phase === 'security') {
        if (b.length < 1) break
        if (b[0] !== 1) return stop('unsupported security type')
        forward.push(b.subarray(0, 1)); this.buf = b.subarray(1); this.phase = 'init'
      } else if (this.phase === 'init') {
        if (b.length < 1) break
        forward.push(b.subarray(0, 1)); this.buf = b.subarray(1); this.phase = 'msg'
      } else {
        if (b.length < 1) break
        let len: number
        switch (b[0]) {
          case 0: len = 20; break
          case 2: {
            if (b.length < 4) return { forward }
            const n = b.readUInt16BE(2)
            if (n > MAX_ENCODINGS) return stop('too many encodings')
            len = 4 + 4 * n; break
          }
          case 3: len = 10; break
          case 4: len = 8; break
          case 5: len = 6; break
          case 6: {
            if (b.length < 8) return { forward }
            // A negative length is the Extended Clipboard form (noVNC sends it when the server offers it): |length| bytes follow.
            const n = Math.abs(b.readInt32BE(4))
            if (n > MAX_CUT_TEXT) return stop('cut text too long')
            len = 8 + n; break
          }
          default: return stop(`unknown client message ${b[0]}`)
        }
        if (b.length < len) break
        const input = b[0] === 4 || b[0] === 5 || b[0] === 6
        if (!input || this.allowInput()) forward.push(b.subarray(0, len))
        this.buf = b.subarray(len)
      }
    }
    return { forward }
  }
}
