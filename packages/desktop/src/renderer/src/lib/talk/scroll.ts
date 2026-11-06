/** True when the reader is at the bottom, so the log should keep following new lines. */
export function nearBottom(el: { scrollHeight: number; scrollTop: number; clientHeight: number }, slack = 80): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < slack
}

/** Scroll an approval card into view inside `.transcript`, clear of the floating composer and title (their room comes from the CSS scroll-padding).
 *  A card taller than what is left shows its buttons instead, so Approve is never the part that is hidden. */
export function revealCard(card: HTMLElement, behavior: ScrollBehavior = 'auto'): void {
  const target = card.offsetHeight > roomOf(card) ? card.querySelector<HTMLElement>('.approval-actions') ?? card : card
  target.scrollIntoView({ block: 'nearest', behavior })
}

/** What is visible in `.transcript` between the floating title and composer (client height minus both scroll paddings). */
function roomOf(el: HTMLElement): number {
  const sc = el.closest<HTMLElement>('.transcript')
  const cs = sc && getComputedStyle(sc)
  return sc && cs ? sc.clientHeight - (parseFloat(cs.scrollPaddingTop) || 0) - (parseFloat(cs.scrollPaddingBottom) || 0) : Infinity
}

export type Newest = { id: string; reply: boolean; streaming: boolean }
/** A reply that finished in this render: newest id changed, or newest went streaming -> finished. `prev` null = baseline (load/reload), never an arrival. */
export function replyLanded(prev: Newest | null, next: Newest | null): boolean {
  return !!prev && !!next && next.reply && !next.streaming && (prev.id !== next.id || prev.streaming)
}

/** Reply row taller than the room between header and composer: align its top under the header (CSS scroll-padding) and return true. Otherwise false, nothing moved. */
export function openAtTop(row: HTMLElement): boolean {
  if (row.offsetHeight <= roomOf(row)) return false
  row.scrollIntoView({ block: 'start' })
  return true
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
