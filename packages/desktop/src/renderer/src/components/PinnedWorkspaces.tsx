import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../context'
import { ViewActive } from './KeepAlive'
import { WebTab } from './WebTab'
import './pinnedworkspace.css'
import { pinItemId, usePinnedSites, type PinnedSite } from '../lib/pinnedSites'
import { DIRTY_FORM_JS, barHeld, discardable, idleSince, noteBot, touchSite, unloadSite, useWorkspaceState } from '../lib/pinnedWorkspace'
import type { StageItem } from '../lib/stage'

const HIDE_MS = 200 // focus passing between the bar's own controls and menus is not leaving it
const SWEEP_MS = 60_000

/** One pinned site's workspace: the whole content area, no chat, no Bot tabs and no toolbar. ⌘L brings the slim toolbar over the page's top edge for as long as the owner is in it (lib/pinnedWorkspace.ts barHeld). */
const Workspace = memo(function Workspace({ pin, on }: { pin: PinnedSite; on: boolean }) {
  const root = useRef<HTMLDivElement>(null)
  const [bar, setBar] = useState(false)
  const hide = useRef<ReturnType<typeof setTimeout>>()
  // `botId` is empty on purpose: the page belongs to no Bot's tab set, so no Bot is told it exists (WebTab reports it as nobody's).
  const tab = useMemo<StageItem>(() => ({ id: pinItemId(pin.id), kind: 'web', ref: pin.id, botId: '', title: pin.title || pin.home }), [pin.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const noop = useCallback(() => {}, [])
  const held = (navigated = false) => {
    const el = root.current
    const f = el?.querySelector('.wtb :focus')
    return barHeld({ on, focus: !f ? null : f.matches('input') ? 'address' : 'control', menuOpen: !!el?.querySelector('.wtb [aria-expanded="true"]'), navigated })
  }
  const gone = () => { clearTimeout(hide.current); setBar(false) }
  // Asked again while it is up: an open menu takes focus out of the bar and gives it back, or to the page, with no blur here.
  const leave = () => { clearTimeout(hide.current); hide.current = setTimeout(function again() { if (held()) hide.current = setTimeout(again, HIDE_MS); else setBar(false) }, HIDE_MS) }
  useEffect(() => { if (!on) gone(); return () => clearTimeout(hide.current) }, [on]) // eslint-disable-line react-hooks/exhaustive-deps
  // The page went somewhere (the pin's record follows its address): the bar goes, and a focused button lets go so it does not come straight back.
  useEffect(() => { if (held(true)) return; root.current?.querySelector<HTMLElement>('.wtb :focus')?.blur(); gone() }, [pin.url]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={root} className={`pws-item${on ? ' on' : ''}`} data-pin={pin.id} data-bar={bar || undefined} aria-label={pin.name || pin.title || pin.home} role="region" {...(on ? {} : { inert: '' })}
      onFocusCapture={(e) => { if (on && (e.target as Element).closest('.wtb')) { clearTimeout(hide.current); setBar(true) } }} onBlurCapture={() => { if (on) leave() }}>
      <ViewActive.Provider value={on}>
        <WebTab tab={tab} focused={on} close={noop} setTitle={noop} setDirty={noop} />
      </ViewActive.Provider>
    </div>
  )
})

/**
 * Every pinned site opened this run, mounted side by side and never display:none, so a page keeps its scroll, sign-in and form text when a Bot is in front.
 * A site loads only when it is first opened. One idle for 30 minutes is discarded (not while it holds unsaved form input or plays audio) and loads again from its last address.
 */
export function PinnedWorkspaces() {
  const { view, selectedId, setView } = useApp()
  const pins = usePinnedSites()
  const ws = useWorkspaceState()
  const front = view === 'site' ? ws.active : null
  useEffect(() => { if (view === 'chat') noteBot(selectedId) }, [view, selectedId]) // where a link out of a pinned site opens as a tab
  useEffect(() => { if (view === 'site' && (!ws.active || !pins.some((p) => p.id === ws.active))) setView('chat') }, [view, ws.active, pins, setView]) // the open site was unpinned or closed
  useEffect(() => { for (const id of ws.loaded) if (!pins.some((p) => p.id === id)) unloadSite(id) }, [pins, ws.loaded])
  useEffect(() => { if (front) touchSite(front) }, [front])
  useEffect(() => {
    const t = setInterval(() => {
      void (async () => {
        const now = Date.now()
        for (const id of ws.loaded) {
          const since = idleSince(id)
          if (since === undefined || !discardable({ id, active: front, idleMs: now - since, dirty: false, audible: false })) continue
          const wv = document.querySelector<HTMLElement & { executeJavaScript(c: string): Promise<unknown>; isCurrentlyAudible?(): boolean }>(`.pws-item[data-pin="${CSS.escape(id)}"] webview`)
          let dirty = true, audible = false // unknown means keep it
          try { dirty = (await wv?.executeJavaScript(DIRTY_FORM_JS)) !== false; audible = !!wv?.isCurrentlyAudible?.() } catch { /* the page is gone or loading: keep it */ }
          if (!dirty && !audible && discardable({ id, active: front, idleMs: Date.now() - (idleSince(id) ?? now), dirty, audible })) unloadSite(id)
        }
      })()
    }, SWEEP_MS)
    return () => clearInterval(t)
  }, [ws.loaded, front])
  const list = ws.loaded.flatMap((id) => pins.find((p) => p.id === id) ?? [])
  if (list.length === 0) return null
  return <div className={`pws${front ? ' on' : ''}`} data-testid="pinned-workspaces">{list.map((p) => <Workspace key={p.id} pin={p} on={front === p.id} />)}</div>
}
