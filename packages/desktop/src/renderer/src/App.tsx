import { BotEditor } from './components/BotEditor'
import { Chat } from './components/Chat'
import { CodeDockHost } from './components/code/CodeDockHost'
import { Dock } from './components/Dock'
import { CrewView } from './components/CrewView'
import { MeetingHost } from './components/meetings/MeetingHost'
import { Onboarding } from './components/onboarding/Onboarding'
import { HaltedBanner } from './components/HaltedBanner'
import { Sidebar } from './components/Sidebar'
import { Switcher } from './components/Switcher'
import { AppProvider, useApp } from './context'
import { Apps } from './pages/Apps'
import { Inbox } from './pages/Inbox'
import { Library } from './pages/Library'
import { Routines } from './pages/Routines'
import { Settings } from './pages/Settings'
import { Tasks } from './pages/Tasks'
import { TalkProvider } from './components/TalkProvider'
import { Avatar, EmptyState, MarkOnWater } from './ui'

function Shell() {
  const { view, selected, selectedCrew, editor, setEditor } = useApp()
  return (
    <div className="app">
      <Sidebar />
      <main className="main">
        <HaltedBanner />
        <MeetingHost />
        <CodeDockHost />
        {view === 'chat' && (selectedCrew
          ? <CrewView key={selectedCrew.id} />
          : selected
          ? <Chat key={selected.id} />
          : (
            <EmptyState
              icon={<MarkOnWater size={72} />}
              title="No Bots"
              action={<button className="btn primary" onClick={() => setEditor({})}>Create a Bot</button>}
            />
          ))}
        {view === 'inbox' && <Inbox />}
        {view === 'tasks' && <Tasks />}
        {view === 'routines' && <Routines />}
        {view === 'library' && <Library />}
        {view === 'apps' && <Apps />}
        {view === 'settings' && <Settings />}
      </main>
      <Dock />
      {editor && <BotEditor key={editor.agent?.id ?? 'new'} />}
      <Switcher />
      <Onboarding />
    </div>
  )
}

export function App() {
  return (
    <AppProvider>
      <TalkProvider><Shell /></TalkProvider>
    </AppProvider>
  )
}
