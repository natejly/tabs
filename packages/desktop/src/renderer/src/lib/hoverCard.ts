/** Chrome's tab hover-card delay: 300 ms on a pinned-size tab (64 px or less), rising logarithmically to 800 ms at the standard 256 px width. */
export function cardDelay(tabWidth: number): number {
  const w = Math.min(256, Math.max(64, tabWidth))
  return Math.round(300 + 500 * (Math.log(w / 64) / Math.log(256 / 64)))
}
