import { lazy, Suspense, useEffect, useMemo, useRef } from 'react'
import { Workbench } from './components/Workbench'
import { Dock } from './components/Dock'
import { HaltedBanner } from './components/HaltedBanner'
import { RecoveryBanner } from './components/Recovery'
import { KeyNav } from './components/KeyNav'
import { ShortcutHints } from './components/ShortcutHints'
import { Sidebar } from './components/Sidebar'
import { Switcher } from './components/Switcher'
import { Omnibox } from './components/Omnibox'
import { AppProvider, useApp } from './context'
import { PluginPanels, VoiceGate } from './components/PluginSurfaces'
import { desktopPlugins } from './lib/pluginHost'
import { pluginDesktops } from './plugins/registry'
import { botColorOf, botStyle } from './lib/botColor'
import { clearHelp, useHelpLine } from './lib/helpme'
import { initRail, toggleRail, useRailHidden } from './lib/railHidden'
import { Icon } from './components/icons'
import { Avatar, Banner, ConfirmHost, Tip, EmptyState, MarkOnWater, PageFallback } from './ui'

function HelpNote() {
  const text = useHelpLine()
  const { view, page } = useApp()
  const skip = useRef(true)
  useEffect(() => { if (skip.current) { skip.current = false; return }; clearHelp() }, [view, page])
  if (!text) return null
  return <div className="help-line" role="status"><p>{text}</p></div>
}

const Library = lazy(() => import('./pages/Library').then((m) => ({ default: m.Library })))
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })))
const BotEditor = lazy(() => import('./components/BotEditor').then((m) => ({ default: m.BotEditor })))
const CrewView = lazy(() => import('./components/CrewView').then((m) => ({ default: m.CrewView })))
const Onboarding = lazy(() => import('./components/onboarding/Onboarding').then((m) => ({ default: m.Onboarding })))

initRail()
for (const d of pluginDesktops) desktopPlugins.add(d)
for (const d of pluginDesktops) desktopPlugins.setEnabled(d.id, true)

/** Shown only while the sidebar is hidden: beside the traffic lights, amber dot when any Bot needs you. */
function RailReveal() {
  const { agents } = useApp()
  const needs = agents.filter((a) => a.status === 'waiting').length
  return (
    <Tip label={`Show sidebar · ${/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+'}\\`} side="bottom">
      <button type="button" className="rail-reveal btn ghost icon" aria-label={needs ? `Show sidebar, ${needs} ${needs === 1 ? 'Bot needs' : 'Bots need'} you` : 'Show sidebar'} onClick={() => toggleRail(true)}>
        <Icon name="panel" />{needs > 0 && <span className="rail-reveal-dot" />}
      </button>
    </Tip>
  )
}

function Shell() {
  const { view, selected, selectedCrew, editor, setEditor, offline } = useApp()
  const railOff = useRailHidden()
  const color = botColorOf(selected ?? undefined)
  const botVars = useMemo(() => botStyle(color), [color])
  // An unfocused window pauses every CSS animation (html.blurred in styles.css): idle avatars otherwise burn CPU and GPU in the background.
  useEffect(() => {
    const el = document.documentElement
    const set = () => el.classList.toggle('blurred', !document.hasFocus())
    set()
    window.addEventListener('blur', set); window.addEventListener('focus', set)
    return () => { window.removeEventListener('blur', set); window.removeEventListener('focus', set); el.classList.remove('blurred') }
  }, [])
  return (
    <div className="app" data-offline={offline || undefined} style={botVars}>
      <Sidebar />
      {railOff && <RailReveal />}
      <main className="main">
        <div className="main-drag" />
        {offline && <Banner kind="warn">Reconnecting…</Banner>}
        <HaltedBanner />
        <RecoveryBanner />
        <HelpNote />
        <PluginPanels slot="shell" />
        {view === 'chat' && (selectedCrew
          ? <Suspense fallback={<PageFallback />}><CrewView key={selectedCrew.id} /></Suspense>
          : selected
          ? <Workbench />
          : (
            <EmptyState
              icon={<MarkOnWater size={72} />}
              title="No Bots"
              action={<button className="btn primary" onClick={() => setEditor({})}>Create a Bot</button>}
            />
          ))}
        {view === 'library' && <Suspense fallback={<PageFallback />}><Library /></Suspense>}
        {view === 'settings' && <Suspense fallback={<PageFallback />}><Settings /></Suspense>}
      </main>
      <Dock />
      {editor && <Suspense fallback={null}><BotEditor key={editor.agent?.id ?? 'new'} /></Suspense>}
      <Switcher />
      <Omnibox />
      <PluginPanels slot="overlay" />
      <ShortcutHints />
      <KeyNav />
      <Suspense fallback={null}><Onboarding /></Suspense>
    </div>
  )
}

export function App() {
  return (
    <AppProvider>
      <VoiceGate><Shell /></VoiceGate>
      <ConfirmHost />
    </AppProvider>
  )
}
