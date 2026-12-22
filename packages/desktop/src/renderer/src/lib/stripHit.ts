/**
 * The tab strip's no-drag boxes (toprail.css .bs-hit). Chromium builds the window's drag mask from every element's app-region box unclipped by an overflow ancestor,
 * later elements winning, so a tab scrolled out of the strip kept a no-drag hole in the title bar outside it and the window would not drag there. Each tab's hit box is
 * cut to the part of the tab its scroller shows.
 */
export type Span = { left: number; right: number }

/** How much to trim off each side of a tab's hit box so it stays inside the scroller's visible span; null when none of the tab shows. */
export function hitInsets(tab: Span, view: Span): { l: number; r: number } | null {
  const l = Math.max(0, view.left - tab.left), r = Math.max(0, tab.right - view.right)
  return l + r >= tab.right - tab.left ? null : { l, r }
}

/** Apply hitInsets to every tab and group chip under `root` (each against its own scroller). */
export function clipTabHits(root: HTMLElement): void {
  for (const tab of root.querySelectorAll<HTMLElement>('.bs-tab, .bs-gh')) {
    const box = tab.closest<HTMLElement>('.bs-scroll, .bs-bot-list')
    if (!box) continue
    const v = box.getBoundingClientRect(), t = tab.getBoundingClientRect()
    const cut = hitInsets(t, v)
    tab.toggleAttribute('data-off', !cut)
    const l = cut ? `${Math.ceil(cut.l)}px` : '', r = cut ? `${Math.ceil(cut.r)}px` : ''
    if (tab.style.getPropertyValue('--hit-l') !== l) tab.style.setProperty('--hit-l', l)
    if (tab.style.getPropertyValue('--hit-r') !== r) tab.style.setProperty('--hit-r', r)
  }
}
