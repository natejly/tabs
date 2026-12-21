import type { CodeEngineId, CodeEngineView, CodeRepo, Routine, RoutineCode } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { useApp } from '../../context'
import { Checkbox, Field, Select } from '../../ui'
import { codeApi } from '../claude-code/api'
import { t } from '../../../../shared/i18n'

/** The routine form's "Runs in" fields as typed: where a run lands (a Bot's chat or a coding session), and the gate script. */
export interface CodeForm { on: boolean; repoId: string; engine: string; model: string; effort: string; destination: RoutineCode['destination']; send: RoutineCode['send']; settle: boolean; gate: string }

export const EMPTY_CODE: CodeForm = { on: false, repoId: '', engine: '', model: '', effort: '', destination: 'new', send: 'queue', settle: false, gate: '' }

export const codeFormOf = (r?: Pick<Routine, 'code' | 'gate'>): CodeForm => r?.code
  ? { on: true, repoId: r.code.repoId, engine: r.code.engine ?? '', model: r.code.model ?? '', effort: r.code.effort ?? '', destination: r.code.destination, send: r.code.send, settle: !!r.code.settle, gate: r.gate ?? '' }
  : { ...EMPTY_CODE, gate: r?.gate ?? '' }

/** The `code` the API takes, or null to clear it (edits). Keeps the session a continue/fresh task already follows. */
export function codeOf(f: CodeForm, prev?: RoutineCode): RoutineCode | null {
  if (!f.on || !f.repoId) return null
  return {
    repoId: f.repoId, destination: f.destination, send: f.send,
    ...(f.engine ? { engine: f.engine as CodeEngineId } : {}), ...(f.model ? { model: f.model } : {}), ...(f.effort ? { effort: f.effort as NonNullable<RoutineCode['effort']> } : {}),
    ...(f.destination === 'new' && f.settle ? { settle: true } : {}),
    ...(f.destination !== 'new' && prev?.repoId === f.repoId && prev.sessionId ? { sessionId: prev.sessionId } : {}),
  }
}

const DESTINATIONS = [
  { value: 'new', get label() { return t('A new session each run') } }, { value: 'continue', get label() { return t('One session, keeping its conversation') } }, { value: 'fresh', get label() { return t('One session, cleared before each run') } },
]
const SENDS = [{ value: 'queue', get label() { return t('Queue behind a running turn') } }, { value: 'steer', get label() { return t('Steer a running turn, or start one') } }]

/** Fields for a scheduled task that runs in a coding session. Every known set is a select. Project, engine, model and effort come from what the server offers. */
export function CodeTargetFields({ value: v, onChange, bot }: { value: CodeForm; onChange: (v: CodeForm) => void; /** Set when the routine belongs to a Bot (reminders and crews run in chat only). */ bot: boolean }) {
  const { settings } = useApp()
  const [repos, setRepos] = useState<CodeRepo[]>([])
  const [engines, setEngines] = useState<CodeEngineView[]>([])
  useEffect(() => { codeApi.config().then((c) => setRepos(c.repos.filter((r) => !r.archived))).catch(() => {}); codeApi.engines().then(setEngines).catch(() => {}) }, [])
  const set = (p: Partial<CodeForm>) => onChange({ ...v, ...p })
  const eng = engines.find((e) => e.id === v.engine)
  return (
    <>
      {bot && (
        <Field label={t('Runs in')}>{(id) => <Select id={id} label={t('Runs in')} value={v.on ? 'code' : 'chat'} onChange={(x) => set({ on: x === 'code' })} options={[{ value: 'chat', label: t('The Bot\'s chat') }, { value: 'code', label: t('A coding session') }]} />}</Field>
      )}
      {v.on && (
        <>
          <Field label={t('Project')}>{(id) => <Select id={id} label={t('Project')} value={v.repoId} onChange={(x) => set({ repoId: x })} options={[{ value: '', label: t('Pick a project') }, ...repos.map((r) => ({ value: r.id, label: r.label }))]} />}</Field>
          <div className="row gap wrap">
            <Field label={t('Engine')}>{(id) => <Select id={id} label={t('Engine')} value={v.engine} onChange={(x) => set({ engine: x, model: '', effort: '' })} options={[{ value: '', label: t('The Bot\'s choice') }, ...engines.map((e) => ({ value: e.id, label: e.label }))]} />}</Field>
            {eng && eng.models.length > 0 && <Field label={t('Model')}>{(id) => <Select id={id} label={t('Model')} value={v.model} onChange={(x) => set({ model: x })} options={[{ value: '', label: t('Default') }, ...eng.models.map((m) => ({ value: m.id, label: m.label }))]} />}</Field>}
            {eng?.efforts && <Field label={t('Effort')}>{(id) => <Select id={id} label={t('Effort')} value={v.effort} onChange={(x) => set({ effort: x })} options={[{ value: '', label: t('Default') }, ...eng.efforts!.map((e) => ({ value: e, label: e }))]} />}</Field>}
          </div>
          <Field label={t('Each run goes to')}>{(id) => <Select id={id} label={t('Each run goes to')} value={v.destination} onChange={(x) => set({ destination: x as CodeForm['destination'] })} options={DESTINATIONS} />}</Field>
          {v.destination !== 'new' && <Field label={t('If the session is busy')}>{(id) => <Select id={id} label={t('If the session is busy')} value={v.send} onChange={(x) => set({ send: x as CodeForm['send'] })} options={SENDS} />}</Field>}
          {v.destination === 'new' && <Checkbox checked={v.settle} onChange={(x) => set({ settle: x })} label={t('Discard the session when a run has nothing to report')} />}
        </>
      )}
      {settings.routineGateScripts && (
        <Field label={t('Gate script (optional)')}>{(id) => <input id={id} className="input" value={v.gate} maxLength={2000} placeholder={t('Runs first; the run goes ahead only if it exits 0')} onChange={(e) => set({ gate: e.target.value })} />}</Field>
      )}
    </>
  )
}

/** Why the code fields cannot be saved yet, or undefined. */
export const codeBlocker = (v: CodeForm): string | undefined => (v.on && !v.repoId ? 'Pick a project for the coding session.' : undefined)
