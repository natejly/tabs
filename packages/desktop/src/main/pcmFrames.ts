/** Parses `[u32 LE length][payload]` frames from a byte stream. */
const MAX_FRAME = 1 << 20

export class FrameParser {
  private buf: Buffer = Buffer.alloc(0)
  constructor(private onFrame: (frame: Buffer) => void) {}

  push(chunk: Buffer): void {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk
    while (this.buf.length >= 4) {
      const n = this.buf.readUInt32LE(0)
      if (n === 0 || n > MAX_FRAME) {
        this.buf = Buffer.alloc(0)
        throw new Error(`Bad audio frame length ${n}`)
      }
      if (this.buf.length < 4 + n) return
      const frame = Buffer.from(this.buf.subarray(4, 4 + n)) // copy: the chunk buffer may be reused
      this.buf = this.buf.subarray(4 + n)
      this.onFrame(frame)
    }
  }
}
