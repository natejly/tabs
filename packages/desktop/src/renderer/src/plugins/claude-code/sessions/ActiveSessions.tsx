import type { CodeSession } from '@boathouse/protocol'
import { prHint } from '../tab/prState'
import { useRef, useState, type KeyboardEvent } from 'react'
import { formatRelative } from '../../../lib/format'
import { modelDisplay } from '../../../lib/modelDisplay'
import { Button } from '../../../ui'
import { ACTIVE_LABEL, ACTIVE_TOP, activeKind, isEndKey, lastActivity } from './active'
import { useEndSessions } from './EndSessions'
import { t } from '../../../../../shared/i18n'

const inField = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
const where = (s: CodeSession, repo: (id: string) => string): string => (s.peer ? s.cwd.split('/').filter(Boolean).pop() ?? s.cwd : repo(s.repoId))

/** Every live session, whatever it is doing: top 5, "Show all (N)" for the rest. Rows end on ✕ or Delete; Shift/Cmd-click selects several. `sessions` arrives sorted (active.ts). */
export function ActiveSessions({ sessions, repo, now, onOpen, onChanged }: { sessions: CodeSession[]; repo: (id: string) => string; now: number; onOpen: (s: CodeSession, beside: boolean) => void; onChanged: () => void }) {
  const [all, setAll] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const root = useRef<HTMLElement>(null)
  const live = new Set(sessions.map((s) => s.id))
  const chosen = sessions.filter((s) => picked.has(s.id))
  const { end, dialog } = useEndSessions((ids) => { setPicked((p) => new Set([...p].filter((x) => !ids.includes(x)))); onChanged() })
  const shown = all ? sessions : sessions.slice(0, ACTIVE_TOP)
  if (!sessions.length) return null

  const key = (e: KeyboardEvent<HTMLElement>) => {
    const row = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>('[data-active-row]') : null
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!row || inField(e.target)) return
      const rows = [...(root.current?.querySelectorAll<HTMLElement>('[data-active-row] .ss-row') ?? [])]
      const i = rows.findIndex((r) => r.closest('[data-active-row]') === row)
      rows[i + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
      e.preventDefault(); return
    }
    if (!isEndKey({ key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey, onRow: !!row, inField: inField(e.target) })) return
    const id = row!.dataset.activeRow!
    e.preventDefault()
    void end(picked.has(id) && picked.size > 1 ? chosen : sessions.filter((s) => s.id === id))
  }
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (!n.delete(id)) n.add(id); return n })

  return (
    <section ref={root} className="pane-section ss-group ss-active" aria-label={t('Active sessions')} data-testid="sessions-active" onKeyDown={key}>
      <div className="ss-recent">
        <h3 className="ss-recent-h">{t('Active')}</h3>
        {chosen.length > 0 && <Button variant="ghost" size="sm" className="ss-endsel" data-testid="active-end-selected" onClick={() => void end(chosen)}>{`End selected (${chosen.length})`}</Button>}
      </div>
      <ul className="list compact">
        {shown.map((s) => {
          const k = activeKind(s)
          const sel = picked.has(s.id) && live.has(s.id)
          return (
            <li key={s.id} className="item-col pane-tile ss-tile ss-act" data-active-row={s.id} data-kind={k} data-selected={sel ? '' : undefined}>
              <Button variant="ghost" className="pane-row ss-row" data-session={s.id} data-state={k} aria-pressed={picked.size ? sel : undefined}
                onClick={(e) => { if (e.shiftKey || e.metaKey) toggle(s.id); else onOpen(s, e.ctrlKey) }}>
                <span className="ss-main">
                  <span className="ss-line"><span className="truncate item-title" title={s.title}>{s.title}</span><span className="ss-chip" data-kind={k} data-testid="active-chip">{ACTIVE_LABEL[k]}</span></span>
                  <span className="hint truncate">{[s.machineLabel ?? s.peer?.label ?? 'This computer', [where(s, repo), s.branch].filter(Boolean).join(' / '), prHint(s), s.model ? modelDisplay(s.model) : '', formatRelative(lastActivity(s), now)].filter(Boolean).join(' · ')}</span>
                </span>
              </Button>
              <span className="ss-acts" data-always={k === 'sleeping' ? '' : undefined}>
                {k === 'sleeping' && <Button variant="ghost" size="sm" data-testid="active-wake" tip="Open it. It wakes when you send a message." onClick={() => onOpen(s, false)}>{t('Wake')}</Button>}
                <Button variant="ghost" size="sm" className="icon" icon="x" aria-label={`End ${s.title}`} data-testid="active-end" tip="End session" onClick={() => void end([s])} />
              </span>
            </li>
          )
        })}
      </ul>
      {sessions.length > ACTIVE_TOP && <Button variant="ghost" size="sm" className="ss-settled" aria-expanded={all} data-testid="active-more" onClick={() => setAll((v) => !v)}>{all ? t('Show less') : `Show all (${sessions.length})`}</Button>}
      {dialog}
    </section>
  )
}
