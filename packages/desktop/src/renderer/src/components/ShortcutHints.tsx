import { useEffect, useState } from 'react'
import { shortcutLabel } from '../lib/shortcuts'

const HOLD_MS = 200
type Hint = { id: string; label: string; x: number; y: number }

/** Holding ⌘ (Ctrl off-Mac) alone for 200ms badges every [data-shortcut] element with its key. Any other key, keyup, blur or hide cancels. */
export function ShortcutHints() {
  const [hints, setHints] = useState<Hint[] | null>(null)
  useEffect(() => {
    const mod = /Mac/.test(navigator.platform) ? 'Meta' : 'Control'
    let timer: ReturnType<typeof setTimeout> | undefined
    const off = () => { clearTimeout(timer); setHints(null) }
    const show = () => setHints([...document.querySelectorAll<HTMLElement>('[data-shortcut]')].flatMap((el, i) => {
      const r = el.getBoundingClientRect()
      const label = shortcutLabel(el.dataset.shortcut ?? '')
      if (!el.contains(document.elementFromPoint(r.x + r.width / 2, r.bottom - 4))) return [] // its foot is scrolled away or covered: the badge there would land on another button
      return label && !(document.documentElement.hasAttribute('data-session-jump') && el.dataset.shortcut?.startsWith('agent:')) && r.width > 0 && r.height > 0 ? [{ id: `${i}`, label, x: r.right - 4, y: r.bottom - 4 }] : []
    }))
    const down = (e: KeyboardEvent) => {
      if (e.key !== mod) return off()
      if (e.repeat || e.shiftKey || e.altKey) return
      timer = setTimeout(show, HOLD_MS)
    }
    const up = (e: KeyboardEvent) => { if (e.key === mod) off() }
    document.addEventListener('keydown', down, true)
    document.addEventListener('keyup', up, true)
    window.addEventListener('blur', off)
    document.addEventListener('visibilitychange', off)
    return () => {
      off()
      document.removeEventListener('keydown', down, true)
      document.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', off)
      document.removeEventListener('visibilitychange', off)
    }
  }, [])
  if (!hints?.length) return null
  return <div className="kbd-hints" aria-hidden="true">{hints.map((h) => <kbd key={h.id} style={{ left: h.x, top: h.y }}>{h.label}</kbd>)}</div>
}
