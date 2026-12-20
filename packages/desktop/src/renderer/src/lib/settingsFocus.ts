/** Deep-link landing (T3 Code's pattern): scroll the row to the centre, focus it, pulse an inset ring 650 ms twice (set-hit in styles.css). Polls because the page may still be mounting. */
export function flashSetting(id: string): void {
  let tries = 0
  const t = setInterval(() => {
    const el = document.querySelector<HTMLElement>(`.settings-page [data-setting="${id}"]`)
    if (el) {
      clearInterval(t)
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
      el.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' })
      el.tabIndex = -1
      el.focus({ preventScroll: true })
      el.classList.remove('set-hit'); void el.offsetWidth // restart if it is already pulsing
      el.classList.add('set-hit')
      setTimeout(() => el.classList.remove('set-hit'), 1400)
    } else if (++tries > 20) clearInterval(t)
  }, 100)
}
