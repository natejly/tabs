const unmark = new WeakMap<Element, () => void>()
/** "You landed here": marks a row for a moment. A row has one mark: another one, whatever its class, takes the old one off with its timer and starts over. Under Reduce Motion the class draws a still outline (styles.css). */
export function flashRow(el: HTMLElement, cls = 'entry-flash', ms = 2200): void {
  unmark.get(el)?.()
  void el.offsetWidth // restarts the animation
  el.classList.add(cls)
  const timer = setTimeout(() => el.classList.remove(cls), ms)
  unmark.set(el, () => { clearTimeout(timer); el.classList.remove(cls) })
}

/** Scroll to a task, routine, memory, or message once its view has mounted. */
export function reveal(id: string): void {
  let n = 0
  const tick = () => {
    const el = document.getElementById(id)
    if (el) { el.scrollIntoView({ block: 'center' }); flashRow(el); return }
    if (++n < 12) setTimeout(tick, 50)
  }
  setTimeout(tick, 40)
}
