import type { Routine } from '@boathouse/protocol'
import { useState } from 'react'
import { api, errText } from '../../../api'
import { useApp } from '../../../context'
import { nextText, routineSubtitle } from '../../../lib/routines'
import { Button, Switch, useNow } from '../../../ui'
import { t } from '../../../../../shared/i18n'

const DEST: Record<string, string> = { new: 'new session each run', continue: 'one session', fresh: 'one session, fresh each run' }
const dot = (r: Routine): string => (r.lastResult?.outcome === 'error' ? 'failed' : r.lastResult?.outcome === 'rejected' ? 'skipped' : r.lastRunAt ? 'ok' : 'never')

/** T3's thread Automations panel: the scheduled tasks that feed this session, with a status, schedule, enable switch and Run now. Nothing renders when there are none. */
export function AutomationsSection({ sessionId }: { sessionId: string }) {
  const { routines } = useApp()
  const now = useNow(30_000)
  const [err, setErr] = useState<string | null>(null)
  const mine = routines.filter((r) => r.code?.sessionId === sessionId && r.state !== 'done')
  if (!mine.length) return null
  const wrap = (p: Promise<unknown>) => { setErr(null); p.catch((e) => setErr(errText(e))) }
  return (
    <div data-testid="dp-automations">
      <ul className="dp-servers">
        {mine.map((r) => (
          <li key={r.id} className="dp-row" data-status={dot(r)}>
            <span className="grow truncate" title={`${r.name} · ${DEST[r.code!.destination]} · ${r.code!.send === 'steer' ? 'steer' : 'queue'}`}>{r.name}<span className="hint"> {t(' · {v0} · next {v1}', { v0: routineSubtitle({ ...r, state: 'active', needs: undefined }), v1: nextText(r, now) })}</span></span>
            <span className="hint">{dot(r)}</span>
            <Switch checked={r.state === 'active'} label={`${r.name} enabled`} onChange={(on) => wrap(api.setRoutinePaused(r.id, !on))} />
            <Button size="sm" variant="ghost" aria-label={`Run ${r.name} now`} onClick={() => wrap(api.runRoutine(r.id))}>{t('Run now')}</Button>
          </li>
        ))}
      </ul>
      {err && <p className="dp-empty" role="alert">{err}</p>}
    </div>
  )
}
