import type { CodeSession } from '@boathouse/protocol'
import { useEffect, useMemo } from 'react'
import { useApp } from '../../context'
import { codeApi } from '../claude-code/api'
import { codingRows, type CodingRow } from './rows'
import { EmptyState } from '../../ui'
import { useCodeConfig, usePoll, useVisible } from './hooks'

const tone: Record<string, string> = { Running: 'info', Waiting: 'warn', Stalled: 'warn', Done: 'ok', Failed: 'bad' }

/** This Bot's Claude Code sessions. Polls while the window is visible; null until the first answer. */
export function useBotSessions(agentId: string, on = true): { sessions: CodeSession[] | null; reload: () => Promise<void> } {
  const visible = useVisible()
  const { data, reload } = usePoll(
    () => (on ? codeApi.sessions().catch(() => [] as CodeSession[]) : Promise.resolve([] as CodeSession[])),
    on && visible ? 5000 : null,
    on,
  )
  const sessions = useMemo(() => data && data.filter((s) => s.agentId === agentId).sort((a, b) => b.createdAt - a.createdAt), [data, agentId])
  return { sessions, reload }
}

/** Running and recent Claude Code, Cursor and Codex sessions. A Claude Code row opens its session page. */
export function CodingSessions({ agentId, focus }: { agentId: string; focus?: string }) {
  const { openBeside, tasks } = useApp()
  const { sessions } = useBotSessions(agentId)
  const { config } = useCodeConfig()
  const rows = useMemo(() => sessions && codingRows(sessions, tasks, config?.repos ?? [], agentId), [sessions, tasks, config, agentId])
  if (!rows) return <p className="hint">Loading sessions…</p>
  return <CodingSessionList rows={rows} focus={focus} onOpen={(r) => openBeside({ type: 'code', id: r.sessionId ?? r.id, title: r.title, kind: r.cli === 'Cursor' ? 'cursor' : r.cli === 'Codex' ? 'codex' : undefined }, agentId)} />
}

export function CodingSessionList({ rows, focus, onOpen }: { rows: CodingRow[]; focus?: string; onOpen(r: CodingRow): void }) {
  useEffect(() => { if (focus) document.getElementById(`coding-${focus}`)?.scrollIntoView({ block: 'nearest' }) }, [focus, rows])
  if (rows.length === 0) return <EmptyState title="No coding sessions" />
  return (
    <div className="stack gap-3">
      {rows.map((r) => (
        <button
          key={r.id}
          id={`coding-${r.id}`}
          type="button"
          className="session-card"
          aria-current={focus === r.id ? 'true' : undefined}
          data-testid="coding-session"
          onClick={() => onOpen(r)}
        >
          <div className="row gap">
            <span className="grow truncate item-title" title={r.title}>{r.title}</span>
            <span className="badge">{r.cli}</span>
            {r.status && <span className={`badge ${tone[r.status] ?? ''}`}>{r.status}</span>}
          </div>
          <span className="hint truncate">Your Mac · {r.place}{r.activity ? ` · ${r.activity}` : ''}{r.commit ? ` · ${r.commit}` : ''}</span>
        </button>
      ))}
    </div>
  )
}
