// One shared IntersectionObserver marks Bot icons that are out of view (`data-off`) so CSS pauses their animations.
let io: IntersectionObserver | null | undefined
const get = () => io === undefined ? (io = typeof IntersectionObserver === 'function' ? new IntersectionObserver((es) => { for (const e of es) e.target.toggleAttribute('data-off', !e.isIntersecting) }) : null) : io

/** Watch an icon element; returns the cleanup. */
export function watchOffscreen(el: Element | null): () => void {
  const o = el && get()
  if (!o || !el) return () => {}
  o.observe(el)
  return () => o.unobserve(el)
}

// A hidden window gets no frames; mark the root so CSS can pause loops instead of resuming mid-animation.
if (typeof document !== 'undefined') {
  const sync = () => document.documentElement.toggleAttribute('data-win-hidden', document.hidden)
  document.addEventListener('visibilitychange', sync)
  sync()
}
