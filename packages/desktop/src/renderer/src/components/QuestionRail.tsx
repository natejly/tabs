import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
import { emit } from '../lib/bus'
import { plainText, type RailQuestion } from '../lib/questionRail'
import { Button } from '../ui'
import { t } from '../../../shared/i18n'
import './question-rail.css'

const NEAR = 80 // px from the chat's right edge
const OPEN_MS = 80
const APART = 6 // px: the closest two drawn marks may sit
const HEADER = 48, COMPOSER = 168 // what lies over the transcript's top and bottom
const TOP = HEADER + 8 // where a jump lands
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** One small mark per question the owner asked, at the chat's right edge: hover (or focus) previews it, a click scrolls there. Idle until the pointer comes near or the reader scrolls. */
export function QuestionRail({ items, root, ready, onJump }: { items: RailQuestion[]; root: RefObject<HTMLDivElement>; /** Every row is drawn (a chat first draws its newest ones). */ ready: boolean; /** The reader is leaving the bottom: stop following it. */ onJump(): void }) {
  const [scrolls, setScrolls] = useState(false)
  const [bar, setBar] = useState(0) // the real scrollbar's width: the marks stay left of it
  const [step, setStep] = useState(1) // more marks than fit: draw every nth (all stay under the pointer and the arrows)
  const [near, setNear] = useState(false)
  const [scrolling, setScrolling] = useState(false)
  const [hover, setHover] = useState(-1)
  const [focus, setFocus] = useState(-1)
  const [open, setOpen] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const current = useRef(-1)
  const ids = items.map((i) => i.id).join(' ')
  // The question on screen and the one tab stop are set on the elements, not in state: a scroll through hundreds of marks must not re-render them.
  const mark = useCallback(() => {
    const l = list.current
    if (!l) return
    const all = l.querySelectorAll('button'), at = current.current
    const held = l.contains(document.activeElement) ? document.activeElement : null
    const stop = held ?? all[at] ?? all[all.length - 1]
    all.forEach((b, i) => {
      if (b.tabIndex !== (b === stop ? 0 : -1)) b.tabIndex = b === stop ? 0 : -1
      if (i === at) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current')
    })
  }, [])
  useLayoutEffect(mark)
  const count = items.length
  useLayoutEffect(() => {
    const l = list.current
    if (!l) return
    const fit = () => setStep(Math.max(1, Math.ceil((count * APART) / (l.offsetHeight || count * APART))))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(l)
    return () => ro.disconnect()
  }, [count, scrolls])

  useEffect(() => {
    const el = root.current, wrap = el?.parentElement
    if (!el || !wrap) return
    let box: DOMRect | null = null, timer: ReturnType<typeof setTimeout> | undefined
    const size = () => { box = null; setScrolls(el.scrollHeight > el.clientHeight + 1); setBar(el.offsetWidth - el.clientWidth) }
    const ro = new ResizeObserver(size)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    const flash = () => { setScrolling(true); clearTimeout(timer); timer = setTimeout(() => setScrolling(false), 1000) }
    const scroll = () => { if (el.scrollHeight - el.scrollTop - el.clientHeight > NEAR) flash() } // pinned to the newest (a streaming reply) is not the reader scrolling
    const move = (e: PointerEvent) => { if (e.pointerType === 'touch') return; box ??= wrap.getBoundingClientRect(); setNear(e.clientX >= box.right - NEAR) }
    const leave = () => { box = null; setNear(false) }
    el.addEventListener('scroll', scroll, { passive: true })
    el.addEventListener('wheel', flash, { passive: true })
    wrap.addEventListener('pointermove', move)
    wrap.addEventListener('pointerleave', leave)
    return () => { ro.disconnect(); clearTimeout(timer); el.removeEventListener('scroll', scroll); el.removeEventListener('wheel', flash); wrap.removeEventListener('pointermove', move); wrap.removeEventListener('pointerleave', leave) }
  }, [root])

  // The question on screen: the newest once it has started above the composer, else the first showing, else the one whose answer fills the view.
  // A handful of reads (a binary search, rows are in order), a few times a second while scrolling and once when it stops: nothing per frame.
  useEffect(() => {
    const el = root.current
    if (!el || !scrolls) return
    const order = ids.split(' '), rows: (Element | null)[] = []
    const row = (i: number) => (rows[i]?.isConnected ? rows[i]! : (rows[i] = el.querySelector(`[id="entry-${order[i]}"]`)))
    let timer: ReturnType<typeof setTimeout> | undefined
    const find = () => {
      clearTimeout(timer); timer = undefined
      const view = el.getBoundingClientRect()
      if (!view.height) return
      const top = (i: number) => row(i)?.getBoundingClientRect().top ?? -Infinity // a row not drawn yet is an older one, above
      let now = order.length - 1
      if (top(now) >= view.bottom - COMPOSER) {
        let lo = 0, hi = now
        while (lo < hi) { const mid = (lo + hi) >> 1; if (top(mid) < view.top + HEADER) lo = mid + 1; else hi = mid }
        now = top(lo) < view.bottom - COMPOSER ? lo : lo - 1
      }
      if (now !== current.current) { current.current = now; mark() }
    }
    const later = () => { timer ??= setTimeout(find, 200) }
    find()
    el.addEventListener('scroll', later, { passive: true })
    el.addEventListener('scrollend', find)
    return () => { clearTimeout(timer); el.removeEventListener('scroll', later); el.removeEventListener('scrollend', find) }
  }, [root, ids, ready, scrolls, mark])

  const shown = hover >= 0 ? hover : focus
  const wanted = shown >= 0 && shown < items.length
  useEffect(() => {
    if (!wanted) return setOpen(false)
    const timer = setTimeout(() => setOpen(true), OPEN_MS)
    return () => clearTimeout(timer)
  }, [wanted])
  // Beside its mark, kept inside the rail's height.
  useLayoutEffect(() => {
    const c = card.current, l = list.current
    if (!c || !l) return
    const mid = l.offsetTop + ((shown + 0.5) / items.length) * l.offsetHeight
    c.style.top = `${Math.max(0, Math.min(mid - c.offsetHeight / 2, l.parentElement!.clientHeight - c.offsetHeight))}px`
  })

  // Built once per set of questions and pointed-at mark: a streaming reply hands over a new `items` for every few words.
  const asked = items.map((i) => `${i.id} ${i.q}`).join('\n')
  const marks = useMemo(() => items.map((it, i) => (
    <li key={it.id}>
      <Button variant="ghost" className="qrail-mark" aria-label={plainText(it.q).slice(0, 200) || t('Question {n}', { n: i + 1 })} data-quiet={i % step ? '' : undefined} data-near={shown >= 0 && Math.abs(i - shown) < 3 ? Math.abs(i - shown) : undefined}
        onMouseDown={(e) => e.preventDefault()} onFocus={(e) => { mark(); if (e.currentTarget.matches(':focus-visible')) setFocus(i) }} />
    </li>
  )), [asked, shown, step, mark]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!scrolls) return null

  const jump = (i: number) => {
    const el = root.current, row = el?.querySelector<HTMLElement>(`[id="entry-${items[i]!.id}"]`)
    if (!el || !row) return
    const gap = () => row.getBoundingClientRect().top - el.getBoundingClientRect().top - TOP
    const by = gap()
    const smooth = !reduced() && Math.abs(by) < el.clientHeight * 3
    if (by < -1) onJump()
    // Off-screen rows have estimated heights: once there, correct by what is left.
    const settle = () => { const rest = gap(); if (Math.abs(rest) > 2) el.scrollTop += rest }
    if (smooth) el.addEventListener('scrollend', settle, { once: true })
    el.scrollTo({ top: el.scrollTop + by, behavior: smooth ? 'smooth' : 'auto' })
    if (!smooth) requestAnimationFrame(settle)
    row.classList.remove('entry-flash')
    void row.offsetWidth // restart the highlight when the same one is picked again
    row.classList.add('entry-flash')
    setTimeout(() => row.classList.remove('entry-flash'), 2200)
  }
  /** The mark nearest the pointer: the whole column is the target, however close the marks are. */
  const nearest = (e: MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return Math.max(0, Math.min(items.length - 1, Math.floor(((e.clientY - r.top) / r.height) * items.length)))
  }
  /** The mark that has the keyboard (or would take it). */
  const tabStop = () => Math.max(0, Array.from(list.current?.querySelectorAll('button') ?? []).findIndex((b) => b.tabIndex === 0))
  /** Enter, or a screen reader, presses one mark's own button: go to that one. A pointer lands on the column. */
  const picked = (e: MouseEvent<HTMLElement>) => {
    const i = Array.from(list.current?.querySelectorAll('button') ?? []).indexOf((e.target as Element).closest('button')!)
    return i >= 0 ? i : e.detail ? nearest(e) : tabStop()
  }
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    const from = tabStop()
    const to = e.key === 'ArrowUp' ? from - 1 : e.key === 'ArrowDown' ? from + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : null
    if (to === null && e.key !== 'Escape') return
    e.preventDefault(); e.stopPropagation()
    if (to === null) { (document.activeElement as HTMLElement).blur(); return emit('focus-composer') }
    list.current?.querySelectorAll('button')[Math.max(0, Math.min(items.length - 1, to))]?.focus()
  }
  const q = wanted ? items[shown]! : null
  return (
    <div className="qrail" data-show={near || scrolling || undefined} style={{ right: bar }}>
      <ul ref={list} className="qrail-list" aria-label={t('Questions in this chat')} style={{ height: `min(100%, ${items.length * 12}px)` }}
        onPointerMove={(e) => { if (e.pointerType !== 'touch') setHover(nearest(e)) }} onPointerLeave={() => setHover(-1)}
        onClick={(e) => jump(picked(e))} onKeyDown={keys}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setFocus(-1) }}>
        {marks}
      </ul>
      {q && open && (
        <div ref={card} className="qrail-card" aria-hidden="true">
          <div className="qrail-q">{plainText(q.q)}</div>
          {q.a && <div className="qrail-a">{plainText(q.a)}</div>}
        </div>
      )}
    </div>
  )
}
