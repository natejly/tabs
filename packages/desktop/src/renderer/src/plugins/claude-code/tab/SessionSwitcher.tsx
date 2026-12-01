import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import type { CodeSession } from '@boathouse/protocol'
import { formatRelative } from '../../../lib/format'
import { itemFor, replaceItem, type StageItem } from '../../../lib/stage'
import { Button, Menu, type MenuEntry } from '../../../ui'
import { codeApi } from '../api'
import { at, stateLabel } from '../sessions/model'

/** Hovering the edge tab opens the list after HOVER_IN ms and folds it HOVER_OUT ms after the pointer leaves the tab and the list (same feel as the Full layout's chat tab). */
const HOVER_IN = 200, HOVER_OUT = 350, LABEL = 'Sessions'
const inside = (t: EventTarget | null, tab: HTMLElement | null) => { const el = t as Element | null; return !!el && (!!tab?.contains(el) || !!el.closest?.(`.ui-menu[aria-label="${LABEL}"]`)) }

/** A tab on the session view's top-left edge: the Bot's recent sessions (newest first) swap the thread shown in this tab; New session goes back to the start composer in the same tab. Hover brings the list out, a press (or a key in the list) pins it. */
export function SessionSwitcher({ tab }: { tab: StageItem }) {
  const [list, setList] = useState<CodeSession[]>([])
  const [open, setOpen] = useState<false | 'hover' | 'pinned'>(false)
  const btn = useRef<HTMLButtonElement>(null)
  const T = useRef({ tIn: 0, tOut: 0, quiet: 0 })
  useEffect(() => {
    let live = true
    const load = () => void codeApi.sessions().then((l) => { if (live) setList(l) }).catch(() => undefined)
    load(); const t = setInterval(load, 8000)
    return () => { live = false; clearInterval(t) }
  }, [])
  const close = () => { const t = T.current; clearTimeout(t.tIn); clearTimeout(t.tOut); t.tIn = t.tOut = 0; t.quiet = Date.now() + 700; setOpen(false) } // an Esc with the pointer still on the tab must not bring the list straight back
  // Hover-opened: fold once the pointer has been off the tab and the list for a moment; a key in the list pins it.
  useEffect(() => {
    if (open !== 'hover') return
    const t = T.current
    const move = (e: PointerEvent) => {
      if (inside(e.target, btn.current)) { clearTimeout(t.tOut); t.tOut = 0 }
      else if (!t.tOut) t.tOut = window.setTimeout(() => { t.tOut = 0; close() }, HOVER_OUT)
    }
    const key = () => setOpen('pinned')
    document.addEventListener('pointermove', move); document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('pointermove', move); document.removeEventListener('keydown', key, true); clearTimeout(t.tOut); t.tOut = 0 }
  }, [open])
  useEffect(() => () => { clearTimeout(T.current.tIn); clearTimeout(T.current.tOut) }, [])
  const enter = (e: RPointerEvent) => {
    const t = T.current
    if (e.pointerType !== 'mouse' || e.buttons || open || t.tIn || Date.now() < t.quiet) return
    t.tIn = window.setTimeout(() => { t.tIn = 0; setOpen((o) => o || 'hover') }, HOVER_IN)
  }
  const leave = () => { const t = T.current; clearTimeout(t.tIn); t.tIn = 0 }
  const now = Date.now()
  const items: MenuEntry[] = [
    ...[...list].filter((s) => !s.settledAt || s.id === tab.ref).sort((a, b) => at(b) - at(a)).slice(0, 12).map((s): MenuEntry => ({
      label: s.title, icon: 'code', desc: `${stateLabel(s)} · ${formatRelative(at(s), now)}`, checked: s.id === tab.ref,
      onSelect: () => { if (s.id !== tab.ref) replaceItem(tab.id, itemFor({ type: 'code', id: s.id, title: s.title }, tab.botId)) },
    })),
    ...(list.length ? ['sep' as const] : []),
    { label: 'New session', icon: 'plus', onSelect: () => replaceItem(tab.id, { kind: 'pane', ref: 'Sessions', botId: tab.botId, title: 'Coding' }) },
  ]
  return (
    <>
      <Button ref={btn} variant="ghost" icon="chevron" className="ct-switch" data-testid="ct-switcher" data-open={open || undefined} aria-label="Switch session" aria-haspopup="menu" aria-expanded={!!open} tip={open ? undefined : 'Switch session'}
        onPointerEnter={enter} onPointerLeave={leave}
        onClick={() => { leave(); if (open === 'pinned') close(); else setOpen('pinned') }}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); setOpen('pinned') } }} />
      {open && <Menu anchor={btn} items={items} label={LABEL} side="right" align="start" offset={4} onClose={close} />}
    </>
  )
}
