/** Scroll to a task, routine, memory, or message once its view has mounted. */
export function reveal(id: string) {
  let n = 0
  const tick = () => {
    const el = document.getElementById(id)
    if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); return }
    if (++n < 12) setTimeout(tick, 50)
  }
  setTimeout(tick, 40)
}
