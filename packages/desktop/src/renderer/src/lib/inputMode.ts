/**
 * Marks <html data-input="key|pointer"> with how the owner last acted. Keyboard-opened surfaces (⌘K, menus opened with
 * Enter, shortcuts) skip their entrance in motion.css; pointer-opened ones play it. Capture phase, so it is set before
 * the handler that opens the surface runs.
 */
export function trackInputMode(root: HTMLElement = document.documentElement, target: Window = window): () => void {
  const set = (m: 'key' | 'pointer') => { if (root.dataset.input !== m) root.dataset.input = m }
  const acted = () => { delete root.dataset.still }
  const key = () => { acted(); set('key') }
  const pointer = () => { acted(); set('pointer') }
  set('pointer')
  root.dataset.still = '' // first paint: no view fades until the owner acts (motion.css view-in)
  target.addEventListener('keydown', key, true)
  target.addEventListener('pointerdown', pointer, true)
  return () => { target.removeEventListener('keydown', key, true); target.removeEventListener('pointerdown', pointer, true) }
}
