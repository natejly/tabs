const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>()
/** "You landed here": marks a row for a moment. Again on the same row starts it over, and the first timer cannot cut the second mark short. Under Reduce Motion the class draws a still outline (styles.css). */
export function flashRow(el: HTMLElement, cls = 'entry-flash', ms = 2200): void {
  clearTimeout(timers.get(el))
  el.classList.remove(cls)
  void el.offsetWidth // restarts the animation
  el.classList.add(cls)
  timers.set(el, setTimeout(() => el.classList.remove(cls), ms))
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
