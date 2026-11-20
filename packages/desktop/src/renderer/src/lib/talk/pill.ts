const p2 = (n: number) => String(n).padStart(2, '0')
/** "03:12", or "1:02:03" past an hour. */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600)
  return `${h ? `${h}:${p2(Math.floor((s % 3600) / 60))}` : p2(Math.floor(s / 60))}:${p2(s % 60)}`
}
export const pillLabel = (botName: string, ms: number): string => `Talking with ${botName} · ${formatElapsed(ms)}`
