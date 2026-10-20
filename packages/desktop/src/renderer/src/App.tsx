import { BotEditor } from './components/BotEditor'
import { Chat } from './components/Chat'
import { Sidebar } from './components/Sidebar'
import { AppProvider, useApp } from './context'
import { Library } from './pages/Library'
import { Routines } from './pages/Routines'
import { Settings } from './pages/Settings'
import { Tasks } from './pages/Tasks'

function Shell() {
  const { view, selected, editor } = useApp()
  return (
    <div className="app">
      <Sidebar />
      <main className="main">
        {view === 'chat' && (selected ? <Chat key={selected.id} /> : <p className="empty">No Bots yet. Create one to get started.</p>)}
        {view === 'tasks' && <Tasks />}
        {view === 'routines' && <Routines />}
        {view === 'library' && <Library />}
        {view === 'settings' && <Settings />}
      </main>
      {editor && <BotEditor key={editor.agent?.id ?? editor.mode} />}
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
