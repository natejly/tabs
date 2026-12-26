import { PROJECT_BUILTIN, PROJECT_LABELS, PROJECT_LAYER_LABELS, type CodeProjectDefaults, type ProjectRow, type ProjectScalar, type ProjectValue } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { errText } from '../../api'
import { useApp } from '../../context'
import { Icon } from '../../components/icons'
import { SettingRow } from '../../pages/settingRow'
import { askConfirm, Banner, Button, Popover, Select, Switch, type SelectOption } from '../../ui'
import { Combobox } from '../../ui/index'
import { usePoll } from '../coding/hooks'
import { codeApi, type ProjectDefaultsView } from './api'
import { useCodeSaved } from './codeConfig'
import { tabApi } from './tab/api'
import { modelChoices } from './tab/claude'
import { t } from '../../../../shared/i18n'

const ENV = '' // the scope value of "All projects"
const OPTS: Partial<Record<ProjectScalar, { value: string; label: string }[]>> = {
  workspace: [{ value: 'new', get label() { return t('New worktree') } }, { value: 'current', get label() { return t('Current checkout') } }],
  autoPull: [{ value: 'true', get label() { return t('On') } }, { value: 'false', get label() { return t('Off') } }],
  mergeMethod: [{ value: 'merge', get label() { return t('Merge commit') } }, { value: 'squash', get label() { return t('Squash') } }, { value: 'rebase', get label() { return t('Rebase') } }],
  submodules: [{ value: 'recursive', get label() { return t('Initialise recursively') } }, { value: 'top', get label() { return t('Top level only') } }, { value: 'skip', get label() { return t('Skip') } }],
  responseStreaming: [{ value: 'full', get label() { return t('Wait for the full reply') } }, { value: 'paragraph', get label() { return t('Show finished paragraphs') } }],
  commitStyle: [{ value: 'repo', get label() { return t('Follow the repository\'s recent commits') } }, { value: 'conventional', get label() { return t('Conventional Commits') } }],
}
/** A value as the owner reads it. */
export const showValue = (k: ProjectScalar, v: ProjectValue | undefined): string => {
  if (v === undefined) return 'not set'
  if (v === '') return k === 'model' ? 'the engine default' : k === 'fallbackModel' ? 'none' : 'empty'
  return OPTS[k]?.find((o) => o.value === String(v))?.label ?? String(v)
}
/** The value the project sets itself, or undefined when it inherits. */
const mine = (row: ProjectRow): ProjectValue | undefined => row.chain.find((l) => l.layer === 'project')?.value
/** The layer below the project, which "Inherit" falls back to. */
const inherited = (row: ProjectRow): ProjectValue | undefined => row.chain.filter((l) => l.layer !== 'project').find((l) => l.value !== undefined)?.value

type ModelOpt = { value: string; label: string; engine: string }

/** New sessions: what every project starts with, then the overrides of one picked project. */
export function ProjectDefaults({ children }: { children?: ReactNode }) {
  const { settings, patchSettings } = useApp()
  const [scope, setScope] = useState(ENV)
  const all = usePoll(() => codeApi.projectDefaults(), null)
  const one = usePoll(() => (scope ? codeApi.projectDefaults(scope) : Promise.resolve(null)), null, scope)
  const [models, setModels] = useState<ModelOpt[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => { void tabApi.engines().then((r) => setModels(r.engines.filter((e) => e.id === 'claude-code' || e.id === 'codex').flatMap((e) => modelChoices(e.id, null, e.models).filter((m) => m.id !== 'default').map((m) => ({ value: m.id, label: m.label, engine: e.id }))))).catch(() => {}) }, [])
  const reloadAll = all.reload, reloadOne = one.reload
  const reload = useCallback(async () => { await Promise.all([reloadAll(), reloadOne()]) }, [reloadAll, reloadOne])
  useCodeSaved(reload) // a project added or renamed above shows in the picker
  const env = all.data
  if (!env) return all.err ? <Banner kind="error">{all.err}</Banner> : null
  const run = async (f: () => Promise<unknown>) => { setProblem(null); try { await f(); await reload() } catch (e) { setProblem(errText(e)) } }
  const data = one.data?.repo ? one.data : null
  const put = (next: CodeProjectDefaults) => run(() => codeApi.putProjectDefaults(data!.repo!.id, next))
  const setScalar = (k: ProjectScalar, v: ProjectValue | undefined) => {
    const next = { ...data!.overrides } as Record<string, unknown>
    if (v === undefined || v === '') delete next[k]; else next[k] = v
    void put(next as CodeProjectDefaults)
  }
  const resetAll = async () => { if (await askConfirm({ title: `Reset ${data!.repo!.label}?`, body: 'Every override for this project goes back to the all-projects setting. Running sessions are not changed.', confirmLabel: t('Reset all'), danger: true })) void put({}) }
  const scopeOpts: SelectOption[] = [{ value: ENV, label: t('Pick a project') }, ...env.projects.map((p): SelectOption => ({ value: p.id, label: p.overrides ? `${p.label} (${p.overrides} override${p.overrides === 1 ? '' : 's'})` : p.label }))]
  const count = env.projects.find((p) => p.id === data?.repo?.id)?.overrides ?? 0
  const claude = models.filter((m) => m.engine === 'claude-code')
  const own = env.own ?? { model: '', workspace: '' }
  const fallback = settings.codeFallbackModel ?? ''
  return (
    <>
      <SettingRow setting="coding.default-model" label={t('Default model')} desc={t('For Claude Code sessions that do not name one.')}>
        <Combobox label={t('Default model')} value={own.model} options={withCurrent(claude, own.model, t('Engine default'))} onChange={(v) => void run(() => codeApi.putEnvDefaults({ model: v }))} />
      </SettingRow>
      <SettingRow setting="models.coding-fallback" label={t('Fallback model')} desc={t('Used by new sessions while a plan is out of usage.')}>
        <Combobox label={t('Fallback model')} value={fallback} options={withCurrent(models, fallback, t('None'))} onChange={(v) => void patchSettings({ codeFallbackModel: v }).then(reload).catch((e) => setProblem(errText(e)))} />
      </SettingRow>
      <SettingRow setting="coding.default-workspace" label={t('Workspace')} desc={t('Where your sessions work. Bot-started ones use a new worktree.')}>
        <Select label={t('Workspace')} value={own.workspace} options={[{ value: '', label: env.automaticWorkspace === 'new' ? t('Automatic (new worktree)') : t('Automatic (current checkout)') }, ...OPTS.workspace!]} onChange={(v) => void run(() => codeApi.putEnvDefaults({ workspace: v as 'new' | 'current' | '' }))} />
      </SettingRow>
      {children}
      <SettingRow setting="coding.scope" label={t('Project overrides')} desc={t('Give one project its own choices.')}>
        <div className="row gap">
          <Combobox label={t('Project overrides')} value={scope} options={scopeOpts} onChange={setScope} />
          {data && <Button size="sm" variant="ghost" icon="undo" disabled={count === 0} onClick={() => void resetAll()}>{t('Reset all')}</Button>}
        </div>
      </SettingRow>
      {data && data.rows.map((row) => <ScalarRow key={`${data.repo!.id}:${row.key}`} row={row} models={claude} data={data} onSet={(v) => setScalar(row.key, v)} />)}
      {data && <ProjectLists data={data} put={put} />}
      {(problem || all.err || one.err) && <Banner kind="error">{problem ?? all.err ?? one.err}</Banner>}
    </>
  )
}

/** The model list with a leading "unset" entry, keeping a stored model the list does not name. */
const withCurrent = (models: { value: string; label: string }[], cur: string, unset: string): SelectOption[] => {
  const byId = new Map(models.map((m) => [m.value, m.label]))
  if (cur && !byId.has(cur)) byId.set(cur, cur)
  return [{ value: '', label: unset }, ...[...byId].map(([value, label]) => ({ value, label }))]
}

/** One setting of the picked project; unset follows all projects. */
function ScalarRow({ row, models, data, onSet }: { row: ProjectRow; models: { value: string; label: string }[]; data: ProjectDefaultsView; onSet(v: ProjectValue | undefined): void }) {
  const k = row.key
  const own = row.source === 'project'
  const [notes, setNotes] = useState(own ? String(row.value) : '')
  useEffect(() => setNotes(own ? String(row.value) : ''), [row.value, own])
  const hint = own ? `Set for ${data.repo!.label}.` : `Following ${PROJECT_LAYER_LABELS[row.source].toLowerCase()}: ${showValue(k, row.value)}.`
  const inheritLabel = `Inherit (${showValue(k, inherited(row) ?? PROJECT_BUILTIN[k])})`
  const cur = String(mine(row) ?? '')
  let control
  if (k === 'model' || k === 'fallbackModel') control = <Combobox label={PROJECT_LABELS[k]} value={cur} options={withCurrent(models, cur, inheritLabel)} onChange={(v) => onSet(v || undefined)} />
  else if (k === 'commitNotes') control = <textarea className="textarea" rows={2} maxLength={500} aria-label={PROJECT_LABELS[k]} placeholder={t('Inherit')} value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => { if (notes.trim() !== (own ? String(row.value) : '')) onSet(notes.trim() || undefined) }} />
  else control = <Select label={PROJECT_LABELS[k]} value={cur} options={[{ value: '', label: inheritLabel }, ...OPTS[k]!]} onChange={(v) => onSet(v === '' ? undefined : v === 'true' ? true : v === 'false' ? false : v)} />
  return (
    <SettingRow label={PROJECT_LABELS[k]} desc={hint}>
      <div className="row gap">{control}<Chain row={row} />{own && <Button variant="ghost" size="sm" icon="undo" aria-label={`Reset ${PROJECT_LABELS[k]}`} tip="Inherit again" onClick={() => onSet(undefined)} />}</div>
    </SettingRow>
  )
}

/** The layers icon: where a value comes from, layer by layer. */
function Chain({ row }: { row: ProjectRow }) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  return (
    <>
      <Button ref={btn} variant="ghost" size="sm" icon="layers" aria-label={`Inheritance of ${PROJECT_LABELS[row.key]}`} aria-expanded={open} tip="Where this value comes from" onClick={() => setOpen((x) => !x)} />
      {open && <Popover anchor={btn} onClose={() => setOpen(false)} role="dialog" label={t('Inheritance')}>
        <ol className="stack gap-1" aria-label={t('Inheritance chain')}>{row.chain.map((l) => <li key={l.layer}><b>{PROJECT_LAYER_LABELS[l.layer]}</b>: {l.value === undefined ? 'inherits' : showValue(row.key, l.value)}{l.layer === row.source ? t(' (used)') : ''}</li>)}</ol>
      </Popover>}
    </>
  )
}

/** Engines, MCP servers and skills: lists a project can narrow or extend. */
function ProjectLists({ data, put }: { data: ProjectDefaultsView; put(d: CodeProjectDefaults): Promise<void> }) {
  const o = data.overrides
  const setEngine = (id: string, on: boolean) => { const e = { ...(o.engines ?? {}) } as Record<string, boolean>; if (on) delete e[id]; else e[id] = false; return put({ ...o, engines: e }) }
  const setMcp = (n: string, m: { enabled: false } | undefined) => { const mcp = { ...(o.mcp ?? {}) }; if (m) mcp[n] = m; else delete mcp[n]; return put({ ...o, mcp }) }
  const setSkill = (n: string, on: boolean) => put({ ...o, disabledSkills: on ? (o.disabledSkills ?? []).filter((x) => x !== n) : [...new Set([...(o.disabledSkills ?? []), n])] })
    return (
    <>
      <SettingRow label={t('Engines for this project')} desc={t('Off stops new sessions on that engine here.')}>
        <div className="stack gap-2">{data.engines.map((e) => <div key={e.id} className="row gap"><span className="grow">{e.label}</span><Switch checked={e.on} label={`${e.label} for ${data.repo!.label}`} onChange={(v) => void setEngine(e.id, v)} /></div>)}</div>
      </SettingRow>
      <SettingRow label={t('MCP servers for this project')} desc={t('Turn a server off for this project.')}>
        <div className="stack gap-2">
          {data.mcp.length === 0 && <span className="hint">{t('No MCP servers found for this folder.')}</span>}
          {data.mcp.map((n) => <div key={n} className="row gap"><span className="grow mono">{n}</span><Switch checked={o.mcp?.[n]?.enabled !== false} label={`${n} for ${data.repo!.label}`} onChange={(v) => void setMcp(n, v ? undefined : { enabled: false })} /></div>)}
        </div>
      </SettingRow>
      <SettingRow label={t('Skills for this project')} desc={t('Off hides a skill from this project\'s sessions.')}>
        <div className="stack gap-2">
          {data.skills.length === 0 && <span className="hint">{t('No skills found.')}</span>}
          {data.skills.map((n) => <div key={n} className="row gap"><span className="grow mono">{n}</span><Switch checked={!(o.disabledSkills ?? []).includes(n)} label={`${n} for ${data.repo!.label}`} onChange={(v) => void setSkill(n, v)} /></div>)}
        </div>
      </SettingRow>
    </>
  )
}
