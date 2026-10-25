import { lazy, Suspense, useEffect, useRef } from 'react'
import { ChatArea } from './components/ChatArea'
import { Dock } from './components/Dock'
import { HaltedBanner } from './components/HaltedBanner'
import { ShortcutHints } from './components/ShortcutHints'
import { Sidebar } from './components/Sidebar'
import { Switcher } from './components/Switcher'
import { AppProvider, useApp } from './context'
import { PluginPanels, VoiceGate } from './components/PluginSurfaces'
import { codingDesktop, desktopPlugins, meetingsDesktop, notchDesktop, voiceDesktop } from './lib/pluginHost'
import { clearHelp, useHelpLine } from './lib/helpme'
import { Avatar, EmptyState, MarkOnWater } from './ui'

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
desktopPlugins.add(codingDesktop)
desktopPlugins.setEnabled('voice', true)
desktopPlugins.setEnabled('meetings', true)
desktopPlugins.setEnabled('notch', true)
desktopPlugins.setEnabled('coding', true)

function Shell() {
  const { view, selected, selectedCrew, editor, setEditor } = useApp()
  return (
    <div className="app">
      <Sidebar />
      <main className="main">
        <HaltedBanner />
        <HelpNote />
        <PluginPanels slot="shell" />
        {view === 'chat' && (selectedCrew
          ? <Suspense fallback={null}><CrewView key={selectedCrew.id} /></Suspense>
          : selected
          ? <ChatArea />
          : (
            <EmptyState
              icon={<MarkOnWater size={72} />}
              title="No Bots"
              action={<button className="btn primary" onClick={() => setEditor({})}>Create a Bot</button>}
            />
          ))}
        {view === 'inbox' && <Suspense fallback={null}><Inbox /></Suspense>}
        {view === 'library' && <Suspense fallback={null}><Library /></Suspense>}
        {view === 'settings' && <Suspense fallback={null}><Settings /></Suspense>}
      </main>
      <Dock />
      {editor && <Suspense fallback={null}><BotEditor key={editor.agent?.id ?? 'new'} /></Suspense>}
      <Switcher />
      <ShortcutHints />
      <Suspense fallback={null}><Onboarding /></Suspense>
    </div>
  )
}

export function App() {
  return (
    <AppProvider>
      <VoiceGate><Shell /></VoiceGate>
    </AppProvider>
  )
}
