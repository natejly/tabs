/** Simple chat shows "working…" while the Bot is busy, or as soon as the owner sends (before the status event arrives). */
export function showWorking(status: string, pending: boolean, advanced: boolean): boolean {
  if (advanced) return false
  return pending || status === 'thinking' || status === 'working'
}
