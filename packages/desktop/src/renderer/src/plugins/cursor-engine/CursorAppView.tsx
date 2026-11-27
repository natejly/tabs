import type { CodeSession } from '@boathouse/protocol'
import { Skeleton } from '../../ui'
import { useApp } from '../../context'
import { ReposSettings } from '../claude-code/ReposSettings'
import { usePoll } from '../coding/hooks'
import { cursorApi } from './api'
import { CursorCard } from './CursorCard'

const SESSION_STATE: Record<string, string> = { queued: 'Queued', running: 'Running', waiting: 'Waiting for you', idle: 'Idle', failed: 'Failed', stopped: 'Stopped', done: 'Done' }

function Sessions() {
  const { data } = usePoll(cursorApi.sessions, 5000)
  const rows: CodeSession[] = data ?? []
  return (
    <section className="card stack gap-2" aria-label="Cursor sessions">
      <strong>Coding</strong>
      {!data && <Skeleton lines={2} />}
      {data && !rows.length && <p className="hint">No Cursor sessions yet. Pick Cursor as a Bot's coding engine, or ask a Bot to use Cursor for a task.</p>}
      {rows.slice(0, 20).map((s) => (
        <div key={s.id} className="row gap" data-session={s.id}>
          <span className="grow truncate">{s.title}</span>
          <span className="hint truncate">{s.cwd.split('/').pop()}</span>
          <span className={`badge ${s.state === 'failed' ? 'bad' : s.state === 'waiting' ? 'warn' : ''}`.trim()}>{SESSION_STATE[s.state] ?? s.state}</span>
        </div>
      ))}
    </section>
  )
}

/** The Cursor app's page: SDK status and sign-in, its sessions, and the repos and permissions it shares with Claude Code. */
export function CursorAppView({ plugin }: { plugin: { enabledGlobally: boolean }; onChanged(): void }) {
  const { devMode } = useApp()
  if (!plugin.enabledGlobally) return null
  return (
    <div className="stack gap-4">
      <CursorCard />
      <Sessions />
      {devMode && <ReposSettings />}
    </div>
  )
}
CursorAppView.showWhenNotReady = true
