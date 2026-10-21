import { BotEditor } from './components/BotEditor'
import { Chat } from './components/Chat'
import { HaltedBanner } from './components/HaltedBanner'
import { Sidebar } from './components/Sidebar'
import { Switcher } from './components/Switcher'
import { AppProvider, useApp } from './context'
import { Activity } from './pages/Activity'
import { Library } from './pages/Library'
import { Routines } from './pages/Routines'
import { Settings } from './pages/Settings'
import { Tasks } from './pages/Tasks'
import { Usage } from './pages/Usage'
import { Blobotar } from './components/Blobotar'
import { EmptyState } from './ui'

function Shell() {
  const { view, selected, editor, setEditor } = useApp()
  return (
    <div className="app">
      <Sidebar />
      <main className="main">
        <HaltedBanner />
        {view === 'chat' && (selected
          ? <Chat key={selected.id} />
          : (
            <EmptyState
              icon={<Blobotar seed="first-bot" size="xl" alive />}
              title="No Bots"
              action={<button className="btn primary" onClick={() => setEditor({ mode: 'bot' })}>Create a Bot</button>}
            />
          ))}
        {view === 'tasks' && <Tasks />}
        {view === 'routines' && <Routines />}
        {view === 'library' && <Library />}
        {view === 'activity' && <Activity />}
        {view === 'usage' && <Usage />}
        {view === 'settings' && <Settings />}
      </main>
      {editor && <BotEditor key={editor.agent?.id ?? editor.mode} />}
      <Switcher />
    </div>
  )
}

export function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  )
}
