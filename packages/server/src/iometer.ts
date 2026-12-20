/** Logical I/O per named operation (Diagnostics > Resource monitor). In memory, reset on restart; call sites add one line next to the real read or write. */
export interface OpIo { op: string; calls: number; readBytes: number; writeBytes: number }
const ops = new Map<string, OpIo>()
export function trackIo(op: string, kind: 'read' | 'write', bytes: number): void {
  const o = ops.get(op) ?? ops.set(op, { op, calls: 0, readBytes: 0, writeBytes: 0 }).get(op)!
  o.calls++
  if (kind === 'read') o.readBytes += bytes
  else o.writeBytes += bytes
}
export const opIo = (): OpIo[] => [...ops.values()].sort((a, b) => b.readBytes + b.writeBytes - (a.readBytes + a.writeBytes))
export const clearOpIo = (): void => ops.clear()
