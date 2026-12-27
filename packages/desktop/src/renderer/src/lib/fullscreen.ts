/** A card's full screen button: in, or back out when it is already the full screen element (Escape leaves too). */
export function toggleFullscreen(el: HTMLElement | null): void {
  if (!el) return
  const done = document.fullscreenElement === el ? document.exitFullscreen?.() : el.requestFullscreen?.()
  void Promise.resolve(done).catch(() => { /* the card stays as it is */ })
}
