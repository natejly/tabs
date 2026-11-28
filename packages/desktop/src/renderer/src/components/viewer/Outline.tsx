import { useEffect, useMemo, useState, type RefObject } from 'react'
import { extractOutline, OUTLINE_MIN } from '../../lib/outline'
import { Icon } from '../icons'
import { Button } from '../../ui'

// Remembered for this window's session, not on disk.
const KEY = 'boathouse.viewerOutline'
const read = (): boolean | undefined => { try { const v = sessionStorage.getItem(KEY); return v === 'open' ? true : v === 'closed' ? false : undefined } catch { return undefined } }
const NARROW = 520

/** A slim rail of a document's headings, shown from four headings on. Collapsed it is a strip with one button; in a narrow pane it starts collapsed. `scroller` is the element the page scrolls in. */
export function Outline({ md, scroller }: { md: string; scroller: RefObject<HTMLElement> }) {
  const heads = useMemo(() => extractOutline(md), [md])
  const [pref, setPref] = useState(read)
  const [wide, setWide] = useState(true)
  const [cur, setCur] = useState(0)
  useEffect(() => {
    const el = scroller.current?.parentElement
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setWide(el.clientWidth >= NARROW))
    ro.observe(el)
    return () => ro.disconnect()
  }, [scroller, heads.length >= OUTLINE_MIN])
  const nodes = () => [...(scroller.current?.querySelectorAll<HTMLElement>('.md h1, .md h2, .md h3, .md h4, .md h5, .md h6') ?? [])]
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const on = () => {
      const top = el.getBoundingClientRect().top + 24
      const hs = nodes()
      let i = 0
      hs.forEach((h, k) => { if (h.getBoundingClientRect().top <= top) i = k })
      setCur(i)
    }
    el.addEventListener('scroll', on, { passive: true, capture: true }) // the page may scroll in a child (the live editor)
    on()
    return () => el.removeEventListener('scroll', on, { capture: true })
  }, [scroller, md]) // eslint-disable-line react-hooks/exhaustive-deps
  if (heads.length < OUTLINE_MIN) return null
  const open = pref ?? wide
  const set = (v: boolean) => { setPref(v); try { sessionStorage.setItem(KEY, v ? 'open' : 'closed') } catch { /* storage blocked */ } }
  const go = (i: number) => nodes()[i]?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  return (
    <aside className={`outline${open ? ' open' : ''}`} aria-label="Outline">
      <Button type="button" aria-label={open ? 'Hide outline' : 'Show outline'} aria-expanded={open} onClick={() => set(!open)} variant="ghost" size="sm" className="icon outline-toggle"><Icon name="tasks" size={14} /></Button>
      {open && (
        <nav>
          <div className="outline-title">Outline</div>
          <ul>
            {heads.map((h, i) => (
              <li key={`${h.line}`}><button type="button" className={`outline-item${i === cur ? ' on' : ''}`} style={{ paddingLeft: `calc(var(--s-2) + ${Math.max(0, h.level - 1)} * var(--s-3))` }} aria-current={i === cur ? 'location' : undefined} onClick={() => go(i)}><span className="truncate">{h.text}</span></button></li>
            ))}
          </ul>
        </nav>
      )}
    </aside>
  )
}
