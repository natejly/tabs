import type { Agent } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../api'
import { archiveSummary, plural, unusedDays } from '../lib/crew'
import { Avatar, Modal, Button, Popover } from '../ui'
import { t } from '../../../shared/i18n'

/** Popover beside the Bench tile: every unused or archived Bot with Archive, Merge into… and Bring back. */
export function BenchPanel({ items, now, onOpen, onArchive, onMerge, onBringBack, onClose }: {
  items: { agent: Agent; archived: boolean }[]
  now: number
  onOpen(a: Agent): void
  onArchive(a: Agent): void
  onMerge(a: Agent): void
  onBringBack(a: Agent): void
  onClose(): void
}) {
  const [tile] = useState(() => ({ current: document.querySelector<HTMLElement>('.rail [data-id="bench"]') })) // the rail's Bench tile, found once
  return (
    <Popover anchor={tile.current ? tile : { x: 80, y: 80 }} onClose={onClose} side="right" align="start" offset={10} role="dialog" label={t('Bench')} focus="panel" className="bench-card">
      <div className="bench-panel">
        <div className="bench-head">{t('Bench')} <span className="hint">{t('Unused for 30 days, or archived. Using a Bot brings it back.')}</span></div>
        <ul className="bench-list">
          {items.map(({ agent: a, archived }) => (
            <li key={a.id} className="bench-row">
              <Button variant="ghost" className="bench-open" onClick={() => { onClose(); onOpen(a) }} title={`Open ${a.name}`}>
                <Avatar agent={a} size={28} />
                <span className="bench-name truncate">{a.name}</span>
                <span className="hint">{archived ? t('Archived') : `Unused ${plural(unusedDays(a, now), 'day')}`}</span>
              </Button>
              <span className="bench-actions">
                {!archived && <Button onClick={() => onArchive(a)} variant="ghost" size="sm">{t('Archive')}</Button>}
                <Button onClick={() => onMerge(a)} variant="ghost" size="sm">{t('Merge into…')}</Button>
                <Button onClick={() => onBringBack(a)} size="sm">{t('Bring back')}</Button>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </Popover>
  )
}

/** Archive confirm: names the routines that will stop, then archives. */
export function ArchiveDialog({ agent, onClose, onDone }: { agent: Agent; onClose(): void; onDone(msg: string): void }) {
  const [names, setNames] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    api.routines(agent.id).then((l) => setNames(l.filter((r) => !r.paused).map((r) => r.name))).catch((e) => { setNames([]); setErr(errText(e)) })
  }, [agent.id])
  const go = async () => {
    setBusy(true)
    try { await api.archiveAgent(agent.id, true); onDone(`Archived ${agent.name}. Bring it back from the Bench.`); onClose() } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <Modal title={`Archive ${agent.name}?`} size="sm" onClose={onClose} footer={
      <>
        <span className="spacer" />
        <Button onClick={onClose}>{t('Cancel')}</Button>
        <Button disabled={busy || names === null} loading={busy} onClick={() => void go()} variant="primary">{t('Archive')}</Button>
      </>
    }>
      <div className="stack gap-3">
        <p>{t('It leaves the rail and the ⌘K results. All of its data is kept.')}</p>
        <p>{names === null ? t('Checking routines…') : archiveSummary(names)}</p>
        {err && <div className="error-text" role="alert">{err}</div>}
      </div>
    </Modal>
  )
}

/** Merge a Bot into another: shows what moves, then archives the source. */
export function MergeDialog({ agent, others, onClose, onDone }: { agent: Agent; others: Agent[]; onClose(): void; onDone(msg: string): void }) {
  const [into, setInto] = useState(others[0]?.id ?? '')
  const [counts, setCounts] = useState<{ files: number; routines: number; memories: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    Promise.all([api.files(agent.id), api.routines(agent.id), api.memories(agent.id)])
      .then(([f, r, m]) => setCounts({ files: f.length, routines: r.length, memories: m.length })).catch(() => setCounts(null))
  }, [agent.id])
  const target = others.find((o) => o.id === into)
  const go = async () => {
    setBusy(true)
    try {
      const r = await api.mergeAgent(agent.id, into)
      onDone(`Merged ${agent.name} into ${target?.name ?? 'the other Bot'}: ${plural(r.files, 'file')}, ${plural(r.routines, 'routine')}, ${plural(r.memories, 'memory', 'memories')} moved. ${agent.name} is archived.`)
      onClose()
    } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <Modal title={`Merge ${agent.name} into…`} size="sm" onClose={onClose} footer={
      <>
        <span className="spacer" />
        <Button onClick={onClose}>{t('Cancel')}</Button>
        <Button disabled={busy || !target} loading={busy} onClick={() => void go()} variant="primary">{t('Merge')}</Button>
      </>
    }>
      <div className="stack gap-3">
        <label className="field">
          <span>{t('Merge into')}</span>
          <select value={into} onChange={(e) => setInto(e.target.value)} aria-label={t('Merge into')}>
            {others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
        <p>
          {t('{v0} and its crew seats move to {v1}. Then {name} is archived.', { v0: counts ? `${plural(counts.files, 'file')}, ${plural(counts.routines, 'routine')}, ${plural(counts.memories, 'memory', 'memories')}` : 'Its files, routines and memories', v1: target?.name ?? 'the other Bot', name: agent.name })}</p>
        {err && <div className="error-text" role="alert">{err}</div>}
      </div>
    </Modal>
  )
}
