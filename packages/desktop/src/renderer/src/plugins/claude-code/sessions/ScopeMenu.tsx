import { useMemo, useState } from 'react'
import { Button, Checkbox, PopoverTrigger } from '../../../ui'
import { Icon } from '../../../components/icons'
import { scoped } from '../../../lib/workspace'
import { t } from '../../../../../shared/i18n'

type Opt = { value: string; label: string }

/** The stored choice for `key` on this device: a JSON list, or the single id the first version kept. */
export function readScope(key: string): string[] {
  try {
    const raw = localStorage.getItem(scoped(key)) ?? ''
    if (raw.startsWith('[')) { const v: unknown = JSON.parse(raw); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [] }
    return raw ? [raw] : []
  } catch { return [] }
}
export function writeScope(key: string, v: readonly string[]): void { try { localStorage.setItem(scoped(key), JSON.stringify(v)) } catch { /* not remembered */ } }

const summary = (all: string, one: string, many: string, chosen: readonly string[], opts: readonly Opt[]): string =>
  chosen.length === 0 ? all : chosen.length === 1 ? opts.find((o) => o.value === chosen[0])?.label ?? one : `${chosen.length} ${many}`

/** The Projects menu beside Search: tick any projects (searchable) and, with several computers, any computers; nothing ticked shows all. Footer: Project settings and Add project. */
export function ScopeMenu({ projects, machines, proj, mach, onProj, onMach, onSettings, onAdd }: {
  projects: readonly Opt[]; machines: readonly Opt[]; proj: readonly string[]; mach: readonly string[]
  onProj(v: string[]): void; onMach(v: string[]): void; onSettings(): void; onAdd?: () => void
}) {
  const [q, setQ] = useState('')
  const ps = useMemo(() => projects.filter((o) => o.value), [projects]), ms = useMemo(() => machines.filter((o) => o.value), [machines])
  const shown = ps.filter((o) => !q.trim() || o.label.toLowerCase().includes(q.trim().toLowerCase()))
  const flip = (list: readonly string[], v: string, on: boolean): string[] => (on ? [...list.filter((x) => x !== v), v] : list.filter((x) => x !== v))
  const text = [summary('All projects', 'Project', 'projects', proj, ps), ms.length > 1 && mach.length ? summary('', 'Computer', 'computers', mach, ms) : ''].filter(Boolean).join(' · ')
  return (
    <PopoverTrigger label={t('Projects')} role="group" content={() => (
      <div className="ss-scope-panel" data-testid="sessions-scope-menu">
        {ps.length > 6 && <input className="ss-search" type="search" placeholder={t('Search projects')} aria-label={t('Search projects')} value={q} onChange={(e) => setQ(e.target.value)} data-autofocus />}
        <div className="ss-scope-list" role="group" aria-label={t('Projects')}>
          <Checkbox checked={proj.length === 0} label={t('All projects')} onChange={() => onProj([])} />
          {shown.map((o) => <Checkbox key={o.value} checked={proj.includes(o.value)} label={o.label} onChange={(on) => onProj(flip(proj, o.value, on))} />)}
          {!shown.length && <p className="hint">{t('No project matches.')}</p>}
        </div>
        {ms.length > 1 && (
          <div className="ss-scope-list" role="group" aria-label={t('Computers')}>
            <Checkbox checked={mach.length === 0} label={t('All computers')} onChange={() => onMach([])} />
            {ms.map((o) => <Checkbox key={o.value} checked={mach.includes(o.value)} label={o.label} onChange={(on) => onMach(flip(mach, o.value, on))} />)}
          </div>
        )}
        <div className="ss-scope-foot">
          <Button variant="ghost" size="sm" onClick={onSettings}>{t('Project settings')}</Button>
          {onAdd && <Button variant="ghost" size="sm" icon="plus" onClick={onAdd}>{t('Add project')}</Button>}
        </div>
      </div>
    )}>
      {(p) => <Button {...p} variant="ghost" size="sm" className="ss-scope" aria-label={`Filter sessions: ${text}`} data-testid="sessions-scope" icon="folder"><span className="truncate">{text}</span><Icon name="chevronDown" size={11} /></Button>}
    </PopoverTrigger>
  )
}
