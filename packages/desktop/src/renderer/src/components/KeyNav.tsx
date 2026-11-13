import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { notifyError, useApp, type View } from '../context'
import { emit, on } from '../lib/bus'
import { toggleRail } from '../lib/railHidden'
import { cycleIndex, keyAction, listIndex, pushMru, msgStep, regionKey, sectionIndex, stepId } from '../lib/keynav'
import { itemIndex, orderRegions, stepRegion } from '../lib/regions'
import { CHEAT_SHEET } from '../lib/shortcuts'
import { VIEWS } from '../lib/nav'
import { Modal } from '../ui'

const MODAL = '[aria-modal="true"]:not(.fullview), [role="menu"]'
const canScroll = (el: Element) => el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)
/** The scroller of the current view: an open full-screen viewer, else the focused tile / page (transcript and .page first). */
function scrollTarget(turns = false): HTMLElement | null {
  const fv = document.querySelector('.fullview')
  const root = fv ?? document.querySelector('.tile.focused') ?? document.querySelector('.main')
  if (!root) return null
  const pref = fv ? [] : [...root.querySelectorAll<HTMLElement>('.transcript, .page')]
  return [...pref, ...root.querySelectorAll<HTMLElement>('*')].find(canScroll) ?? (turns ? root.querySelector<HTMLElement>('.transcript') : null) // short chat: no scroller, still flash/step messages
}
/** Visible J/K items: the sidebar in chat, else the page (the sidebar when the page has none). */
function navItems(chat: boolean): HTMLElement[] {
  if (document.querySelector('.fullview')) return []
  const cur = document.activeElement?.closest('[data-nav-item]')
  const get = (s: string) => [...document.querySelectorAll<HTMLElement>(`${s} [data-nav-item]`)].filter((el) => el.offsetParent !== null)
  const scope = cur ? (cur.closest('.rail') ? '.rail' : '.main') : chat ? '.rail' : '.main'
  const l = get(scope)
  return l.length || cur ? l : get('.rail')
}
const shown = (el: Element | null): el is HTMLElement => !!el && (el as HTMLElement).offsetParent !== null
const ITEM = '[data-nav-item]'
/** Visible regions left to right: 'rail', 'tile:<bot>' (or 'chat'), 'panel'. */
function regions(): string[] {
  const box = (id: string, el: Element | null) => { const r = el && shown(el) ? el.getBoundingClientRect() : null; return r ? [{ id, x: r.left, y: r.top }] : [] }
  const tiles = [...document.querySelectorAll<HTMLElement>('.tile[data-bot]')]
  return orderRegions([
    ...box('rail', document.querySelector('.rail')),
    ...(tiles.length ? tiles.flatMap((t) => box(`tile:${t.dataset.bot}`, t)) : box('chat', document.querySelector('.chat-layout'))),
    ...box('panel', document.querySelector('.right-pane')),
  ])
}
/** The region focus is in; outside the rail and panel it is the focused tile (or the single chat), only when a chat shows. */
function regionOf(t: EventTarget | null, ids: string[], sel: string | null): string | null {
  const el = t as Element | null
  if (el?.closest?.('.rail')) return 'rail'
  if (el?.closest?.('.right-pane')) return 'panel'
  const tile = el?.closest?.('.tile[data-bot]')?.getAttribute('data-bot')
  const c = tile ? `tile:${tile}` : ids.includes('chat') ? 'chat' : `tile:${sel}`
  return ids.includes(c) ? c : null
}
function enter(id: string, select: (id: string) => void) {
  if (id === 'rail') {
    const l = [...document.querySelectorAll<HTMLElement>(`.rail ${ITEM}`)].filter(shown)
    ;(l.find((x) => x.getAttribute('aria-current')) ?? l[0])?.focus()
  } else if (id === 'panel') {
    const t = [...document.querySelectorAll<HTMLElement>('.right-pane [role="tab"]')]
    ;(t.find((x) => x.getAttribute('aria-selected') === 'true') ?? t[0])?.focus()
  } else if (id === 'chat') emit('focus-composer')
  else {
    const bot = id.slice(5)
    select(bot)
    setTimeout(() => document.querySelector<HTMLElement>(`.tile[data-bot="${CSS.escape(bot)}"] textarea[aria-label="Message"]`)?.focus(), 0)
  }
}
/** Switch the panel's tab (wrapping) by clicking it, as RightPane's own tab strip does. */
function panelTab(dir: 1 | -1): boolean {
  const t = [...document.querySelectorAll<HTMLElement>('.right-pane [role="tab"][id^="pane-tab-"]')]
  if (!t.length) return false
  const i = t.findIndex((x) => x.getAttribute('aria-selected') === 'true')
  const n = t[((i < 0 ? t.findIndex((x) => x.tabIndex === 0) : i) + dir + t.length) % t.length]!
  n.click(); n.focus()
  return true
}
const navCur = new WeakMap<HTMLElement, string>()
const fmt = (k: string, mac: boolean) => k.replace(/\bMod\b/g, mac ? '⌘' : 'Ctrl').replace(/\bOpt\b/g, mac ? '⌥' : 'Alt').replace(/\bShift\b/g, mac ? '⇧' : 'Shift')

/** Global keyboard navigation (see lib/keynav.ts for the key map): scrolling, J/K lists, sections, recent Bots, shortcuts sheet. */
export function KeyNav() {
  const app = useApp()
  const [sheet, setSheet] = useState(false)
  const st = useRef(app)
  st.current = app
  const mru = useRef<string[]>([])
  const cycle = useRef<{ ids: string[]; i: number } | null>(null)
  const views = useRef<{ cur: View; prev: View | null }>({ cur: app.view, prev: null })
  useEffect(() => { if (app.selectedId) mru.current = pushMru(mru.current, app.selectedId) }, [app.selectedId])
  useEffect(() => { const v = views.current; if (v.cur !== app.view) { v.prev = v.cur; v.cur = app.view } }, [app.view])
  useEffect(() => on('cheatsheet', () => setSheet(true)), [])
  useEffect(() => {
    const mac = /Mac/.test(navigator.platform)
    const known = (id: string) => st.current.agents.some((a) => a.id === id) || st.current.crews.crews.some((c) => c.id === id)
    let moveTimer: ReturnType<typeof setTimeout> | undefined
    const region = (e: KeyboardEvent): boolean => {
      const ids = regions()
      const cur = regionOf(e.target, ids, st.current.selectedId)
      const zone = !cur ? null : cur === 'rail' || cur === 'panel' ? cur : 'chat'
      const tabs = !!(e.target as Element | null)?.closest?.('.right-pane [role="tablist"]')
      const r = regionKey(e, mac, { zone, tabs }, !!document.querySelector(MODAL))
      if (!r || !cur) return false
      if (r.t === 'tab') { clearTimeout(moveTimer); return panelTab(r.dir) }
      if (r.t === 'move') {
        clearTimeout(moveTimer) // a pending open-on-move must not swap the Bot after focus entered the chat
        const to = stepRegion(ids, cur, r.dir)
        if (!to) return false
        enter(to, st.current.select)
        return true
      }
      const root = document.querySelector(cur === 'rail' ? '.rail' : '.right-pane')
      let l = [...(root?.querySelectorAll<HTMLElement>(cur === 'rail' ? ITEM : `#pane-body ${ITEM}`) ?? [])].filter(shown)
      if (!l.length && cur === 'panel') l = [...(root?.querySelectorAll<HTMLElement>('#pane-body button:not(:disabled), #pane-body a[href]') ?? [])].filter(shown)
      const i = itemIndex(l.indexOf(document.activeElement as HTMLElement), l.length, r.to)
      const el = l[i]
      if (!el) return false
      el.focus()
      el.scrollIntoView({ block: 'nearest' })
      const id = cur === 'rail' ? el.dataset.id : undefined
      clearTimeout(moveTimer)
      // Open-on-move: a Bot/crew opens once the highlight rests on it (debounced); sections, apps and settings only highlight.
      if (id && known(id) && id !== st.current.selectedId) moveTimer = setTimeout(() => st.current.select(id), 150)
      return true
    }
    const run = (a: NonNullable<ReturnType<typeof keyAction>>, e: KeyboardEvent): boolean => {
      const { view, selectedId, select, setView, setSwitcherOpen, agents } = st.current
      const sc = a.startsWith('scroll') || a.startsWith('page') || a.startsWith('turn') ? scrollTarget(a.startsWith('turn')) : null
      const sec = sectionIndex(a)
      if (sec !== null) { const v = VIEWS[sec]; if (!v) return false; setView(v) }
      else if (a === 'scroll-up' || a === 'scroll-down') { if (!sc) return false; sc.scrollBy({ top: a === 'scroll-up' ? -40 : 40 }) }
      else if (a === 'page-up' || a === 'page-down') { if (!sc) return false; sc.scrollBy({ top: (a === 'page-up' ? -1 : 1) * sc.clientHeight * 0.9 }) }
      else if (a === 'turn-prev' || a === 'turn-next') {
        if (!sc) return false
        const base = sc.getBoundingClientRect().top - sc.scrollTop
        const els = [...sc.querySelectorAll<HTMLElement>('[data-nav-msg]')]
        const tops = els.map((el) => el.getBoundingClientRect().top - base)
        const ids = els.map((el) => el.id)
        const c = navCur.get(sc) ?? null
        const ci = c ? ids.indexOf(c) : -1
        const vis = ci >= 0 && tops[ci]! + els[ci]!.offsetHeight > sc.scrollTop && tops[ci]! < sc.scrollTop + sc.clientHeight
        const i = msgStep(tops, ids, c, vis, sc.scrollTop + 16, a === 'turn-next' ? 1 : -1)
        const short = sc.scrollHeight <= sc.clientHeight + 1 // nothing scrolls: the ends are the first/last message, so still flash one
        const el = els[short ? Math.min(els.length - 1, Math.max(0, i)) : i]
        if (el) { navCur.set(sc, el.id); el.classList.remove('msg-flash'); void el.offsetWidth; el.classList.add('msg-flash'); setTimeout(() => el.classList.remove('msg-flash'), 1200) }
        sc.scrollTo({ top: el ? tops[els.indexOf(el)]! - 16 : i < 0 ? 0 : sc.scrollHeight })
      }
      else if (a === 'list-next' || a === 'list-prev') {
        const l = navItems(view === 'chat')
        const cur = l.indexOf(document.activeElement?.closest('[data-nav-item]') as HTMLElement)
        l[listIndex(cur, l.length, a === 'list-next' ? 1 : -1)]?.focus()
        if (!l.length) return false
      }
      else if (a === 'open') (e.target as HTMLElement).closest<HTMLElement>('[data-nav-item]')?.click()
      else if (a === 'back') {
        const fv = document.querySelector('.fullview')
        const prev = views.current.prev
        if (fv) (fv.querySelector<HTMLElement>('[aria-label="Back"]') ?? fv.querySelector<HTMLElement>('[aria-label="Close"]'))?.click()
        else if (prev && prev !== view) setView(prev)
        else return false
      }
      else if (a === 'cheatsheet') setSheet(true)
      else if (a === 'search') { if ((e.target as HTMLElement | null)?.closest?.('.file-editor')) return false; setSwitcherOpen(true) }
      else if (a === 'focus-composer') {
        if ((document.activeElement as HTMLElement | null)?.matches?.('textarea[aria-label="Message"]')) (document.activeElement as HTMLElement).blur()
        else if (view !== 'chat') { setView('chat'); setTimeout(() => emit('focus-composer'), 60) }
        else emit('focus-composer')
      }
      else if (a === 'toggle-sidebar') emit('toggle-sidebar')
      else if (a === 'hide-rail') toggleRail()
      else if (a === 'files') setView('library')
      else if (a === 'new-note') {
        const bots = agents.filter((x) => x.kind === 'bot' && !x.archived)
        const to = bots.find((x) => x.id === selectedId) ?? bots.find((x) => x.isMain) ?? bots[0]
        if (!to) return false
        api.saveToLibrary({ agentId: to.id, text: '# Untitled note\n\n', format: 'md', name: 'Untitled note' })
          .then((f) => st.current.openInLibrary({ type: 'file', id: f.id, title: f.name, version: f.version, kind: f.kind }, to.id)).catch(notifyError)
      }
      else if (a === 'agent-prev' || a === 'agent-next') {
        if (document.querySelector('.tiles')) return false // split screen: its own ⌘⌥arrows move between tiles
        const ids = [...new Set([...document.querySelectorAll<HTMLElement>('.rail [data-id]')].map((x) => x.dataset.id ?? ''))].filter(known)
        const id = stepId(ids, selectedId, a === 'agent-next' ? 1 : -1)
        if (!id) return false
        select(id)
      }
      else if (a === 'mru-next' || a === 'mru-prev') {
        const c = (cycle.current ??= { ids: mru.current.filter(known), i: 0 })
        if (c.ids.length < 2) return false
        c.i = cycleIndex(c.i, c.ids.length, a === 'mru-next' ? 1 : -1)
        select(c.ids[c.i]!)
      }
      return true
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (region(e)) { e.preventDefault(); return }
      const a = keyAction(e, mac, !!document.querySelector(MODAL))
      if (a && run(a, e)) e.preventDefault()
    }
    const end = () => { cycle.current = null }
    const up = (e: KeyboardEvent) => { if (e.key === 'Control') end() }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', end)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', up); window.removeEventListener('blur', end); clearTimeout(moveTimer) }
  }, [])
  if (!sheet) return null
  const mac = /Mac/.test(navigator.platform)
  return (
    <Modal title="Keyboard shortcuts" size="lg" onClose={() => setSheet(false)}>
      <div className="cheat">
        {CHEAT_SHEET.map((g) => (
          <section key={g.group}>
            <h3 className="cheat-head">{g.group}</h3>
            <dl>{g.rows.map(([k, d]) => <div key={k} className="cheat-row"><dt>{k.split(' / ').map((x) => <kbd key={x} className="kbd">{fmt(x, mac)}</kbd>)}</dt><dd>{d}</dd></div>)}</dl>
          </section>
        ))}
      </div>
    </Modal>
  )
}
