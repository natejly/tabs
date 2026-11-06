/** True when the reader is at the bottom, so the log should keep following new lines. */
export function nearBottom(el: { scrollHeight: number; scrollTop: number; clientHeight: number }, slack = 80): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < slack
}

/** Scroll an approval card into view inside `.transcript`, clear of the floating composer and title (their room comes from the CSS scroll-padding).
 *  A card taller than what is left shows its buttons instead, so Approve is never the part that is hidden. */
export function revealCard(card: HTMLElement, behavior: ScrollBehavior = 'auto'): void {
  const sc = card.closest<HTMLElement>('.transcript')
  const cs = sc && getComputedStyle(sc)
  const room = sc && cs ? sc.clientHeight - (parseFloat(cs.scrollPaddingTop) || 0) - (parseFloat(cs.scrollPaddingBottom) || 0) : Infinity
  const target = card.offsetHeight > room ? card.querySelector<HTMLElement>('.approval-actions') ?? card : card
  target.scrollIntoView({ block: 'nearest', behavior })
}

/** True when the card's buttons (or the card) sit inside the transcript's clear area, the same band revealCard aims for. */
export function cardInView(card: HTMLElement): boolean {
  const sc = card.closest<HTMLElement>('.transcript')
  if (!sc) return true
  const cs = getComputedStyle(sc), r = sc.getBoundingClientRect()
  const top = r.top + (parseFloat(cs.scrollPaddingTop) || 0), bottom = r.bottom - (parseFloat(cs.scrollPaddingBottom) || 0)
  const b = (card.querySelector<HTMLElement>('.approval-actions') ?? card).getBoundingClientRect()
  return b.top >= top - 1 && b.bottom <= bottom + 1
}
