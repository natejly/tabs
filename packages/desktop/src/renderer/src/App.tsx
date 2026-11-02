import { lazy, Suspense, useEffect, useRef } from 'react'
import { ChatArea } from './components/ChatArea'
import { Dock } from './components/Dock'
import { HaltedBanner } from './components/HaltedBanner'
import { RecoveryBanner } from './components/Recovery'
import { KeyNav } from './components/KeyNav'
import { ShortcutHints } from './components/ShortcutHints'
import { Sidebar } from './components/Sidebar'
import { Switcher } from './components/Switcher'
import { AppProvider, useApp } from './context'
import { PluginPanels, VoiceGate } from './components/PluginSurfaces'
import { chromeimportDesktop, codingDesktop, desktopPlugins, meetingsDesktop, notchDesktop, voiceDesktop } from './lib/pluginHost'
import { clearHelp, useHelpLine } from './lib/helpme'
import { Avatar, Banner, ConfirmHost, EmptyState, MarkOnWater, PageFallback } from './ui'

function HelpNote() {
  const text = useHelpLine()
  const { view, page } = useApp()
  const skip = useRef(true)
  useEffect(() => { if (skip.current) { skip.current = false; return }; clearHelp() }, [view, page])
  if (!text) return null
  return <div className="help-line" role="status"><p>{text}</p></div>
}

const Inbox = lazy(() => import('./pages/Inbox').then((m) => ({ default: m.Inbox })))
const Library = lazy(() => import('./pages/Library').then((m) => ({ default: m.Library })))
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })))
const BotEditor = lazy(() => import('./components/BotEditor').then((m) => ({ default: m.BotEditor })))
const CrewView = lazy(() => import('./components/CrewView').then((m) => ({ default: m.CrewView })))
const Onboarding = lazy(() => import('./components/onboarding/Onboarding').then((m) => ({ default: m.Onboarding })))

desktopPlugins.add(voiceDesktop)
desktopPlugins.add(meetingsDesktop)
desktopPlugins.add(notchDesktop)
desktopPlugins.add(chromeimportDesktop)
desktopPlugins.add(codingDesktop)
desktopPlugins.setEnabled('voice', true)
desktopPlugins.setEnabled('meetings', true)
desktopPlugins.setEnabled('notch', true)
desktopPlugins.setEnabled('chromeimport', true)
desktopPlugins.setEnabled('coding', true)

function Shell() {
  const { view, selected, selectedCrew, editor, setEditor, offline } = useApp()
  // An unfocused window pauses every CSS animation (html.blurred in styles.css): idle avatars otherwise burn CPU and GPU in the background.
  useEffect(() => {
    const el = document.documentElement
    const set = () => el.classList.toggle('blurred', !document.hasFocus())
    set()
    window.addEventListener('blur', set); window.addEventListener('focus', set)
    return () => { window.removeEventListener('blur', set); window.removeEventListener('focus', set); el.classList.remove('blurred') }
  }, [])
  return (
    <div className="app" data-offline={offline || undefined}>
      <Sidebar />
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
          ? <ChatArea />
          : (
            <EmptyState
              icon={<MarkOnWater size={72} />}
              title="No Bots"
              action={<button className="btn primary" onClick={() => setEditor({})}>Create a Bot</button>}
            />
          ))}
        {view === 'inbox' && <Suspense fallback={<PageFallback />}><Inbox /></Suspense>}
        {view === 'library' && <Suspense fallback={<PageFallback />}><Library /></Suspense>}
        {view === 'settings' && <Suspense fallback={<PageFallback />}><Settings /></Suspense>}
      </main>
      <Dock />
      {editor && <Suspense fallback={null}><BotEditor key={editor.agent?.id ?? 'new'} /></Suspense>}
      <Switcher />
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
