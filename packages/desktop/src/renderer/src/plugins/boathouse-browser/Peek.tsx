import { useEffect, useRef, useState } from 'react'
import { useBrowserPeek, showBotBrowser } from '../../lib/useBrowserPeek'
import { registerToolAddon, type ToolAddonProps } from '../../lib/toolAddons'
import './peek.css'

/** True while the element is on screen (so a scrolled-away row holds no socket). */
function useOnScreen(): [React.RefObject<HTMLButtonElement>, boolean] {
  const ref = useRef<HTMLButtonElement>(null)
  const [on, setOn] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') { setOn(true); return }
    const io = new IntersectionObserver(([e]) => setOn(!!e?.isIntersecting))
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return [ref, on]
}

/** Live thumbnail under a boathouse_browser row: follows the page while the call runs, then keeps its last frame. Click opens the Bot's browser tab. Read-only: no focus, no input. */
function BrowserThumb({ tool, agentId }: ToolAddonProps) {
  const [ref, visible] = useOnScreen()
  const live = tool.status === 'running'
  const { frame } = useBrowserPeek(agentId ?? '', !!agentId && live && visible)
  if (!agentId || (!frame && !live)) return null
  return (
    <button ref={ref} type="button" className="bp-thumb" aria-label="Open the Bot's browser" onClick={() => showBotBrowser(agentId)}>
      {frame ? <img alt="The Bot's page" src={`data:image/jpeg;base64,${frame.data}`} draggable={false} /> : <span className="bp-wait">Loading</span>}
    </button>
  )
}
registerToolAddon('boathouse_browser', BrowserThumb)

/** Hover card for a Bot's browser tab in the strip. Mounted only while hovered, so the socket lives exactly that long. */
export function BotBrowserPeek({ tab, x, y }: { tab: { botId: string }; x: number; y: number }) {
  const { frame, state } = useBrowserPeek(tab.botId, true)
  return (
    <div className="bp-card" role="tooltip" style={{ left: x, top: y }}>
      {frame ? <img alt="" src={`data:image/jpeg;base64,${frame.data}`} draggable={false} /> : <div className="bp-wait">{state && !state.running ? 'Browser is not open' : 'Loading'}</div>}
      {state?.url && <div className="bp-url truncate">{state.title || state.url}</div>}
    </div>
  )
}
