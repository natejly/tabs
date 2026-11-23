import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { ChatStage } from './components/Stage'
import { useStage } from './lib/stage'
import { OpenBox } from './components/OpenBox'
import { NewTabHarness } from './components/NewTabHarness'
import { Dock } from './components/Dock'
import { HaltedBanner } from './components/HaltedBanner'
import { RecoveryBanner } from './components/Recovery'
import { KeyNav } from './components/KeyNav'
import { emit } from './lib/bus'
import { ShortcutHints } from './components/ShortcutHints'
import { Sidebar } from './components/Sidebar'
import { Omnibox } from './components/Omnibox'
import { AppProvider, useApp } from './context'
import { PluginPanels, VoiceGate } from './components/PluginSurfaces'
import { desktopPlugins } from './lib/pluginHost'
import { pluginDesktops } from './plugins/registry'
import { botColorOf, botStyle } from './lib/botColor'
import { clearHelp, useHelpLine } from './lib/helpme'
import { initRail, setStageFull, toggleRail, useRailHidden } from './lib/railHidden'
import { useForwardedKeys } from './lib/forwardedKeys'
import { Icon } from './components/icons'
import { BotWebHost } from './components/BotWebHost'
import { Avatar, Banner, ConfirmHost, Tip, EmptyState, MarkOnWater, PageFallback, Button } from './ui'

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
const Onboarding = lazy(() => import('./components/onboarding/Onboarding').then((m) => ({ default: m.Onboarding })))

initRail()
for (const d of pluginDesktops) desktopPlugins.add(d)
for (const d of pluginDesktops) desktopPlugins.setEnabled(d.id, true)

/** The sidebar toggle, always on the window row right after the traffic lights; amber dot when the sidebar is hidden and any Bot needs you. */
function RailReveal({ hidden }: { hidden: boolean }) {
  const { agents } = useApp()
  const needs = hidden ? agents.filter((a) => a.status === 'waiting').length : 0
  const verb = hidden ? 'Show' : 'Hide'
  return (
    <Tip label={`${verb} sidebar · ${/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+'}\\`} side="bottom">
      <Button type="button" aria-label={needs ? `Show sidebar, ${needs} ${needs === 1 ? 'Bot needs' : 'Bots need'} you` : `${verb} sidebar`} onClick={() => toggleRail(true)} variant="ghost" className="rail-reveal icon">
        <Icon name="panel" />{needs > 0 && <span className="rail-reveal-dot" />}
      </Button>
    </Tip>
  )
}

function Shell() {
  const { view, selected, selectedCrew, editor, setEditor, offline } = useApp()
  const railOff = useRailHidden()
  const stageFull = useStage().full && view === 'chat' && !!(selectedCrew || selected)
  useLayoutEffect(() => { setStageFull(stageFull) }, [stageFull])
  useForwardedKeys()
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
      <a className="skip-link" href="#main" onClick={(e) => { e.preventDefault(); emit('focus-composer') }}>Skip to chat</a>
      <div id="a11y-live" className="sr-only" role="status" aria-live="polite" />
      <div className="window-row"><RailReveal hidden={railOff} /><div id="top-rail-slot" />{view === 'library' && <div className="window-title">Library</div>}</div>
      <div className="app-body">
      <Sidebar />
      <main className="main">
        <div className="main-drag" />
        {offline && <Banner kind="warn">Reconnecting…</Banner>}
        <HaltedBanner />
        <RecoveryBanner />
        <HelpNote />
        <PluginPanels slot="shell" />
        {view === 'chat' && (selectedCrew || selected
          ? <ChatStage />
          : (
            <EmptyState
              icon={<MarkOnWater size={72} />}
              title="No Bots"
              action={<Button onClick={() => setEditor({})} variant="primary">Create a Bot</Button>}
            />
          ))}
        {view === 'library' && <Suspense fallback={<PageFallback />}><Library /></Suspense>}
        {view === 'settings' && <Suspense fallback={<PageFallback />}><Settings /></Suspense>}
        <BotWebHost />{/* here, not in the Stage: the Bot's pages are live webviews, and leaving the chat (Settings, Library) must not destroy them or drop main's open requests */}
      </main>
      </div>
      <Dock />
      {editor && <Suspense fallback={null}><BotEditor key={editor.agent?.id ?? 'new'} /></Suspense>}
      <Omnibox />
      <OpenBox />
      <NewTabHarness />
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
