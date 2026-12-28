import './lib/popScope'
import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { prepaint } from './lib/appearance'
import { trackInputMode } from './lib/inputMode'
import { isAppPop, parsePopHash } from './lib/popout'
import { ErrorBoundary, installErrorReporting } from './lib/reportError'
import { initDragShield } from './lib/dragShield'
import { applyLowFx } from './lib/lowFx'
import './tokens-art.css'
import './styles.css'
import './motion.css'
import './glass.css'
import './ui/primitives.css'
import './ui/popover-motion.css'
import './structure.css'
import './ui/glass.css'
import './liquid-sidebar.css'
import './liquid-chat.css'
import './liquid-overlay.css'
import './liquid-tabs.css'
import './liquid-cards.css'
import './widgets/widgets.css'
import './plugins/genui/genui.css'
import './ui/hover.css'
import './plugins/genui/register'
import { setSystemHour12, setSystemLocale } from './lib/timeFormat'

const ApprovalGallery = lazy(() => import('./components/ApprovalGallery').then((m) => ({ default: m.ApprovalGallery })))
const CalendarGallery = lazy(() => import('./components/CalendarGallery').then((m) => ({ default: m.CalendarGallery })))
const ImsgGallery = lazy(() => import('./components/ImsgGallery').then((m) => ({ default: m.ImsgGallery })))
const CrewGallery = lazy(() => import('./components/crewmate/CrewGallery').then((m) => ({ default: m.CrewGallery })))
const BotIdGallery = lazy(() => import('./components/BotIdGallery').then((m) => ({ default: m.BotIdGallery })))
const MarkGallery = lazy(() => import('./components/MarkGallery').then((m) => ({ default: m.MarkGallery })))
const PrimitivesGallery = lazy(() => import('./components/PrimitivesGallery').then((m) => ({ default: m.PrimitivesGallery })))
const ChatStatesGallery = lazy(() => import('./components/ChatStatesGallery').then((m) => ({ default: m.ChatStatesGallery })))
const QuickEntry = lazy(() => import('./components/QuickEntry').then((m) => ({ default: m.QuickEntry })))
const Overlay = lazy(() => import('./components/overlay/Overlay').then((m) => ({ default: m.Overlay })))

const PopOut = lazy(() => import('./components/PopOut').then((m) => ({ default: m.PopOut })))

installErrorReporting()
prepaint()
applyLowFx()
trackInputMode()
if (window.desktop?.environment.platform === 'darwin') document.documentElement.classList.add('darwin')
if (window.desktop?.environment.vibrancy) document.documentElement.classList.add('vibrant') // transparent page over native vibrancy (glass.css)
// Liquid Glass: main reports live Reduce Transparency (vibrancy off -> glass-solid) and the system accent; the page reports the media queries back.
{
  const root = document.documentElement, linux = window.desktop?.environment.platform === 'linux'
  if (linux && window.desktop?.environment.vibrancy) root.classList.add('backdrop-clear') // see-through without a blur
  window.desktop?.onA11y?.((s) => { root.classList.toggle('vibrant', s.vibrancy); root.classList.toggle('glass-solid', !s.vibrancy && window.desktop.environment.platform === 'darwin'); root.classList.toggle('backdrop-clear', s.vibrancy && linux); root.toggleAttribute('data-square', !!s.square); root.classList.toggle('hi-contrast', s.highContrast) })
  window.desktop?.onGlassAccent?.((a) => { root.style.setProperty('--glass-sys-accent', a.fill); root.style.setProperty('--glass-sys-on-accent', a.fg) })
  // NM-004: the macOS accent becomes --accent-sys on <html>; the system-accent branch of themeVars reads it.
  // Only the accent is live. getColor lags a themeSource flip (a light Tabs theme got white labels in a dark process), so labels, fills and separators stay the stylesheet's HIG table, which matches the measured getColor values (spike in the PR).
  window.desktop?.onSystemLook?.((l) => { root.style.setProperty('--accent-sys', l.accent.accent); root.style.setProperty('--accent-sys-fg', l.accent.fg); root.classList.toggle('accent-graphite', l.accent.graphite); setSystemHour12(l.hour12); setSystemLocale(l.locale) })
  if (window.desktop?.a11yChanged) for (const q of ['(prefers-reduced-transparency: reduce)', '(prefers-contrast: more)']) window.matchMedia(q).addEventListener('change', () => window.desktop.a11yChanged?.())
}

/** `#rowers` / `#calendar` swap in dev galleries (reached only by the dev screenshot hook); `#mock-imessage-*` shows the iMessage UI from fixtures. */
function Root() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const f = () => setHash(location.hash)
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])
  if (hash === '#primitives') return <Suspense fallback={null}><PrimitivesGallery /></Suspense>
  if (hash === '#chat-states') return <Suspense fallback={null}><ChatStatesGallery /></Suspense>
  if (hash.startsWith('#approvals')) return <Suspense fallback={null}><ApprovalGallery /></Suspense>
  if (hash.startsWith('#mock-imessage-')) return <Suspense fallback={null}><ImsgGallery key={hash} hash={hash} /></Suspense>
  return hash.startsWith('#crew') ? <Suspense fallback={null}><CrewGallery perf={hash === '#crew-perf'} /></Suspense> : hash === '#calendar' ? <Suspense fallback={null}><CalendarGallery /></Suspense> : hash.startsWith('#botid') ? <Suspense fallback={null}><BotIdGallery /></Suspense> : hash === '#marks' ? <Suspense fallback={null}><MarkGallery /></Suspense> : <App />
}

/** `#/quick` is the floating quick-entry window: it never mounts App (no second SSE stream). */
const quick = location.hash === '#/quick'

/** `#/overlay` is the meetings assist window. The main process opens it only while meetings is enabled. */
const overlay = location.hash === '#/overlay'

/** `#/pop/<type>/<id>` is a pop-out window: one viewer item, no App. A chat, session or tab window (`chat`, `code`, `web`) runs the whole App for that one thing (lib/popScope.ts). */
const pop = parsePopHash(location.hash)

initDragShield()
createRoot(document.getElementById('root')!).render(<ErrorBoundary><Suspense fallback={null}>{quick ? <QuickEntry /> : overlay ? <Overlay /> : pop && !isAppPop(pop) ? <PopOut item={pop} /> : <Root />}</Suspense></ErrorBoundary>)
