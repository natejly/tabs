import type { CodeSession } from '@boathouse/protocol'
import { useMemo, useSyncExternalStore } from 'react'
import { useApp } from '../../context'
import { currentPane, requestPane, subscribePane } from '../../lib/bus'
import { codeApi } from '../../lib/code/api'
import { codeRail, type CodeRailSession } from '../../lib/code/rail'
import { stateLabel } from '../../lib/code/text'
import { Tip } from '../../ui'
import { Icon } from '../icons'
import { usePoll, useVisible } from './hooks'

// ponytail: only Claude Code has a session list. Pass more arrays into codeRail when another CLI does.

/** Running and recent coding sessions under Code. A click opens the Coding sessions tab on that session. */
export function CodeRail({ wide }: { wide: boolean }) {
  const { select, selectedId, view } = useApp()
  const pane = useSyncExternalStore(subscribePane, currentPane)
  const visible = useVisible()
  const { data } = usePoll(() => codeApi.sessions().catch(() => [] as CodeSession[]), visible ? 2000 : null)
  const rows = useMemo(() => codeRail((data ?? []).map((s) => ({ ...s, cli: 'Claude Code' }))), [data])
  if (!rows.length) return null
  const open = (s: CodeRailSession) => {
    const stay = view === 'chat' && selectedId === s.agentId
    requestPane('Coding sessions', s.id, stay)
    if (!stay) select(s.agentId)
  }
  const on = (s: CodeRailSession) => view === 'chat' && selectedId === s.agentId && pane?.tab === 'Coding sessions' && pane.focus === s.id
  const dot = (s: CodeRailSession) => (s.live || s.state === 'waiting' || s.state === 'queued')
    ? <span className={`rail-dot${s.state === 'waiting' ? '' : ' live'}`} aria-hidden="true" />
    : null
  const label = (s: CodeRailSession) => `${s.title}, ${s.cli}, ${stateLabel(s)}`
  if (wide) {
    return (
      <section className="rail-sec" role="group" aria-label="Code">
        <span className="rail-sec-head">Code</span>
        {rows.map((s) => (
          <button key={s.id} type="button" className={`rail-row${on(s) ? ' active' : ''}`} aria-label={label(s)} aria-current={on(s) ? 'true' : undefined} onClick={() => open(s)}>
            <span className="rail-row-av"><Icon name="terminal" size={20} /></span>
            <span className="rail-row-txt">
              <b className="truncate">{s.title}</b>
              <span className="rail-row-prev truncate">{s.cli} · {stateLabel(s)}</span>
            </span>
            {dot(s)}
          </button>
        ))}
      </section>
    )
  }
  return (
    <div role="group" aria-label="Code">
      <div className="rail-head">Code</div>
      {rows.map((s) => (
        <Tip key={s.id} label={`${s.title} · ${s.cli} · ${stateLabel(s)}`} side="right">
          <button type="button" className={`rail-tile${on(s) ? ' active' : ''}`} aria-label={label(s)} aria-current={on(s) ? 'true' : undefined} onClick={() => open(s)}>
            <Icon name="terminal" size={20} />
            {dot(s)}
          </button>
        </Tip>
      ))}
    </div>
  )
}
