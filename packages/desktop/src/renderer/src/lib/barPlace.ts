// Where a message's toolbar goes so it does not sit on the words: beside the owner's bubble while there is room, else mostly above the message, and under it when the top of the chat would cut it.
export type BarPlace = 'side' | 'top' | 'under'
const GAP = 4, RAISED = 0.85, FADE = 12

export function barPlace(m: { owner: boolean; room: number; headroom: number; barW: number; barH: number }): BarPlace {
  if (m.owner && m.room >= m.barW + GAP) return 'side'
  return m.headroom >= m.barH * RAISED + FADE ? 'top' : 'under'
}

/** Measured only when the pointer or focus arrives, so a long chat costs nothing while it sits. The place lands on the bar as `data-place`. */
export function watchBar(bar: HTMLElement): () => void {
  const msg = bar.parentElement!
  const place = () => {
    const scroller = msg.closest('.transcript'), column = msg.closest('.transcript-col') ?? scroller
    if (!scroller || !column) return
    const r = msg.getBoundingClientRect()
    bar.dataset.place = barPlace({ owner: msg.classList.contains('msg-user'), room: r.left - column.getBoundingClientRect().left, headroom: r.top - scroller.getBoundingClientRect().top, barW: bar.offsetWidth, barH: bar.offsetHeight })
  }
  msg.addEventListener('pointerenter', place)
  msg.addEventListener('focusin', place)
  return () => { msg.removeEventListener('pointerenter', place); msg.removeEventListener('focusin', place) }
}
