import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../context'
import { ViewActive } from './KeepAlive'
import { WebTab } from './WebTab'
import './pinnedworkspace.css'
import { pinItemId, usePinnedSites, type PinnedSite } from '../lib/pinnedSites'
import { DIRTY_FORM_JS, discardable, idleSince, noteBot, touchSite, unloadSite, useWorkspaceState } from '../lib/pinnedWorkspace'
import type { StageItem } from '../lib/stage'

const PEEK_MS = 1800 // the toolbar shows this long when a workspace comes to the front, so it is known to be there
const HIDE_MS = 700
const IDLE_MS = 2500 // no pointer movement on the bar this long: it goes
const SWEEP_MS = 60_000

/** One pinned site's workspace: the whole content area, no chat and no Bot tabs. Its toolbar is a slim overlay that shows from the top edge. */
const Workspace = memo(function Workspace({ pin, on }: { pin: PinnedSite; on: boolean }) {
  const root = useRef<HTMLDivElement>(null)
  const [bar, setBar] = useState(false)
  const moved = useRef(0)
  const hide = useRef<ReturnType<typeof setTimeout>>()
  // `botId` is empty on purpose: the page belongs to no Bot's tab set, so no Bot is told it exists (WebTab reports it as nobody's).
  const tab = useMemo<StageItem>(() => ({ id: pinItemId(pin.id), kind: 'web', ref: pin.id, botId: '', title: pin.title || pin.home }), [pin.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const noop = useCallback(() => {}, [])
  const keepUp = () => { const el = root.current; return !!el && (!!el.querySelector('.wtb input:focus') || !!el.querySelector('.wtb [aria-expanded="true"]')) } // typing an address or an open menu keeps it
  const leave = useCallback(() => {
    clearTimeout(hide.current)
    hide.current = setTimeout(function again() { if (keepUp()) hide.current = setTimeout(again, HIDE_MS); else setBar(false) }, HIDE_MS)
  }, [])
  const reveal = useCallback(() => { clearTimeout(hide.current); setBar(true) }, [])
  useEffect(() => { if (!on) { clearTimeout(hide.current); setBar(false); return }; reveal(); hide.current = setTimeout(leave, PEEK_MS); return () => clearTimeout(hide.current) }, [on]) // eslint-disable-line react-hooks/exhaustive-deps
  // A pointer that goes straight into the page (a guest surface) may never send the host a mouseout, and :hover is not updated either: the bar goes when the pointer has not moved on it for a while.
  useEffect(() => {
    if (!bar) return
    let t: ReturnType<typeof setInterval> | undefined
    const first = setTimeout(() => { t = setInterval(() => { const el = root.current; if (el && Date.now() - moved.current > IDLE_MS && !keepUp()) setBar(false) }, 500) }, PEEK_MS)
    return () => { clearTimeout(first); clearInterval(t) }
  }, [bar]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={root} className={`pws-item${on ? ' on' : ''}`} data-pin={pin.id} data-bar={bar || undefined} aria-label={pin.name || pin.title || pin.home} role="region" {...(on ? {} : { inert: '' })}
      onMouseMove={(e) => { if ((e.target as Element).closest('.wtb, .pws-hot')) { moved.current = Date.now(); if (on && !bar) reveal() } }} // a real move only: hover can be re-reported under a still pointer
      onMouseOut={(e) => { if (on && (e.target as Element).closest('.wtb, .pws-hot')) leave() }}
      onFocusCapture={() => { if (on) reveal() }} onBlurCapture={() => { if (on) leave() }}>
      <ViewActive.Provider value={on}>
        <WebTab tab={tab} focused={on} close={noop} setTitle={noop} setDirty={noop} />
      </ViewActive.Provider>
      <div className="pws-hot" aria-hidden="true" />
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
