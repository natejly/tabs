import type { Agent } from '@boathouse/protocol'
import { useMemo, useState, type CSSProperties as _C } from 'react'
import { botStyleOf } from '../lib/botColor'
import { rankAgents } from '../lib/groupEntries'
import { Avatar, Modal } from '../ui'
import { t } from '../../../shared/i18n'

/** Pick one Bot from a searchable list (↑/↓, Enter, Esc). Known option sets are chosen, never typed as free text. */
export function BotPicker({ bots, title, onPick, onClose }: { bots: Agent[]; title: string; onPick(id: string): void; onClose(): void }) {
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const shown = useMemo(() => rankAgents(q, bots), [q, bots])
  const cur = Math.min(at, Math.max(0, shown.length - 1))
  return (
    <Modal title={title} size="sm" onClose={onClose}>
      <div className="stack gap">
        <input className="input" type="search" placeholder={t('Search Bots')} aria-label={t('Search Bots')} value={q} data-autofocus=""
          onChange={(e) => { setQ(e.target.value); setAt(0) }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(cur + 1, shown.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(cur - 1, 0)) }
            else if (e.key === 'Enter' && shown[cur]) { e.preventDefault(); onPick(shown[cur]!.id) }
          }} />
        <ul className="lib-bot-pick" role="listbox" aria-label={t('Bots')}>
          {shown.map((a, i) => (
            <li key={a.id} role="option" aria-selected={i === cur}>
              <button type="button" className="lib-row bot-scope" style={botStyleOf(a) as _C} aria-current={i === cur ? 'true' : undefined} onClick={() => onPick(a.id)}><Avatar agent={a} size={24} /><span className="truncate grow">{a.name}</span></button>
            </li>
          ))}
          {!shown.length && <li className="hint">{t('No Bots match.')}</li>}
        </ul>
      </div>
    </Modal>
  )
}
