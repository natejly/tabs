import { useEffect, useRef } from 'react'
import { useDevMode } from './devMode'
import { currentItem, layoutOf, useStage, type StageState } from './stage'
import { useRailHidden } from './railHidden'
import { isSessionItem } from './sessionItem'
import { frontScope } from './tabScope'

type CloseTarget = 'tab' | 'thread' | 'window'
/** What the menu bar shows of this window (main/appMenu.ts MenuState, minus full screen, which main knows). Pure, so a test reads it. */
export function menuStateOf(st: StageState, railHidden: boolean, dev: boolean, nav: { back: boolean; fwd: boolean }, site = false) {
  const item = st.shown ? currentItem(st) : undefined
  const hasBrowserTab = site || item?.kind === 'web' // a pinned site in front is a page too: Reload, Back and Forward act on it (WebTab)
  const closeTarget: CloseTarget = !item ? 'window' : isSessionItem(item) ? 'thread' : 'tab'
  const l = layoutOf(st)
  // The session chords read the current item whether or not the Stage is shown (SessionKeys), so the menu's session flag does too.
  const sessionFront = isSessionItem(currentItem(st))
  return { hasBrowserTab, hasThread: !!item, closeTarget, scope: frontScope(st) ?? '', sessionFront, stage: st.shown, layout: l === 'hidden' ? 'chat' as const : l, sidebar: !railHidden, dev, canBack: nav.back, canForward: nav.fwd }
}

/** Tells main what the menu bar needs (labels, checks, enabled flags). Sent on change only; the front page's Back/Forward are sampled once a second while a page is in front. */
export function useMenuState(): void {
  const st = useStage(), rail = useRailHidden(), dev = useDevMode()
  const last = useRef('')
  useEffect(() => {
    const send = () => {
      const pinned = document.querySelector<HTMLElement>('.pws-item.on webview') // parked sites stay laid out, so the one in front is asked for by name
      const wv = (pinned ?? [...document.querySelectorAll<HTMLElement>('webview')].find((w) => w.offsetParent !== null && !w.closest('.pws-item'))) as (HTMLElement & { canGoBack?(): boolean; canGoForward?(): boolean }) | undefined
      let nav = { back: true, fwd: true }
      try { if (wv?.canGoBack) nav = { back: wv.canGoBack(), fwd: wv.canGoForward!() } } catch { /* not attached yet */ }
      const s = menuStateOf(st, rail, dev, nav, !!pinned), k = JSON.stringify(s)
      if (k !== last.current) { last.current = k; window.desktop?.menuState?.(s) }
    }
    send()
    const id = setInterval(send, 1000)
    return () => clearInterval(id)
  }, [st, rail, dev])
}
