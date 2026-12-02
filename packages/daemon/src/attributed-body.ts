/**
 * Pulls the plain text out of a message.attributedBody typedstream blob (what modern macOS stores
 * when message.text is NULL). Pure; returns null when the blob has no readable NSString.
 */
export function decodeAttributedBody(buf: Buffer): string | null {
  const at = buf.indexOf('NSString')
  if (at < 0) return null
  // after the class name come a few header bytes, then '+' (0x2b) and the length-prefixed UTF-8 string
  let p = -1
  for (let i = at + 8; i < Math.min(buf.length, at + 8 + 12); i++) if (buf[i] === 0x2b) { p = i + 1; break }
  if (p < 0 || p >= buf.length) return null
  let len: number
  const b = buf[p]!
  if (b === 0x81) { if (p + 3 > buf.length) return null; len = buf.readUInt16LE(p + 1); p += 3 }
  else if (b === 0x82) { if (p + 5 > buf.length) return null; len = buf.readUInt32LE(p + 1); p += 5 }
  else if (b < 0x80) { len = b; p += 1 }
  else return null
  if (p + len > buf.length) return null
  return buf.toString('utf8', p, p + len)
}
