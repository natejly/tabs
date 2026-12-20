import { PROJECT_BUILTIN, PROJECT_LABELS, PROJECT_LAYER_LABELS, type CodeProjectDefaults, type ProjectRow, type ProjectScalar, type ProjectValue } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { errText } from '../../api'
import { Icon } from '../../components/icons'
import { SettingRow } from '../../pages/settingRow'
import { askConfirm, Banner, Button, Popover, Select, Switch, type SelectOption } from '../../ui'
import { Combobox } from '../../ui/index'
import { usePoll } from '../coding/hooks'
import { codeApi, type ProjectDefaultsView } from './api'
import { tabApi } from './tab/api'
import { modelChoices } from './tab/claude'

const ENV = '' // the scope value of "All projects"
const OPTS: Partial<Record<ProjectScalar, { value: string; label: string }[]>> = {
  workspace: [{ value: 'new', label: 'New worktree' }, { value: 'current', label: 'Current checkout' }],
  autoPull: [{ value: 'true', label: 'On' }, { value: 'false', label: 'Off' }],
  mergeMethod: [{ value: 'merge', label: 'Merge commit' }, { value: 'squash', label: 'Squash' }, { value: 'rebase', label: 'Rebase' }],
  submodules: [{ value: 'recursive', label: 'Initialise recursively' }, { value: 'top', label: 'Top level only' }, { value: 'skip', label: 'Skip' }],
  commitStyle: [{ value: 'repo', label: "Follow the repository's recent commits" }, { value: 'conventional', label: 'Conventional Commits' }],
}
/** A value as the owner reads it. */
export const showValue = (k: ProjectScalar, v: ProjectValue | undefined): string => {
  if (v === undefined) return 'not set'
  if (v === '') return k === 'model' ? 'the engine default' : k === 'fallbackModel' ? 'none' : 'empty'
  return OPTS[k]?.find((o) => o.value === String(v))?.label ?? String(v)
}
/** The value the layer being edited sets itself (project, or all projects), or undefined when it inherits. */
const mine = (row: ProjectRow, project: boolean): ProjectValue | undefined => row.chain.find((l) => l.layer === (project ? 'project' : 'environment'))?.value
/** The layer below the project, which "Inherit" falls back to. */
const inherited = (row: ProjectRow): ProjectValue | undefined => row.chain.filter((l) => l.layer !== 'project').find((l) => l.value !== undefined)?.value

/** The "Applying settings for" selector and the per-project defaults under it (T3 threads-projects-53/54, settings-misc-03, providers-09, automation-56). */
export function ProjectDefaults() {
  const [scope, setScope] = useState(ENV)
  const { data, err, reload } = usePoll(() => codeApi.projectDefaults(scope || undefined), null, scope)
  const [models, setModels] = useState<{ value: string; label: string }[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => { void tabApi.engines().then((r) => setModels(r.engines.filter((e) => e.id === 'claude-code').flatMap((e) => modelChoices(e.id, null, e.models).filter((m) => m.id !== 'default').map((m) => ({ value: m.id, label: m.label }))))).catch(() => {}) }, [])
  if (!data) return err ? <Banner kind="error">{err}</Banner> : null
  const project = data.repo
  const run = async (f: () => Promise<ProjectDefaultsView>) => { setProblem(null); try { await f(); await reload() } catch (e) { setProblem(errText(e)) } }
  const put = (next: CodeProjectDefaults) => run(() => codeApi.putProjectDefaults(project!.id, next))
  const o = data.overrides
  const setScalar = (k: ProjectScalar, v: ProjectValue | undefined) => {
    const next = { ...o } as Record<string, unknown>
    if (v === undefined || v === '') delete next[k]; else next[k] = v
    void put(next as CodeProjectDefaults)
  }
  const resetAll = async () => { if (await askConfirm({ title: `Reset ${project!.label}?`, body: 'Every override for this project goes back to the all-projects setting. Running sessions are not changed.', confirmLabel: 'Reset all', danger: true })) void put({}) }
  const scopeOpts: SelectOption[] = [{ value: ENV, label: 'All projects' }, ...data.projects.map((p): SelectOption => ({ value: p.id, label: p.overrides ? `${p.label} (${p.overrides} override${p.overrides === 1 ? '' : 's'})` : p.label }))]
  const count = data.projects.find((p) => p.id === project?.id)?.overrides ?? 0
  return (
    <section className="stack gap-3" aria-label="Project defaults">
      <h3 className="code-group">Project defaults</h3>
      <SettingRow setting="coding.scope" label="Applying settings for" desc={project ? 'Changes here override the all-projects value for this project only. Leave a row on Inherit to follow it.' : 'The values every project starts from. Pick a project to override them for it.'}>
        <div className="row gap">
          <Combobox label="Applying settings for" value={scope} options={scopeOpts} onChange={setScope} />
          {project && <Button size="sm" variant="ghost" icon="undo" disabled={count === 0} onClick={() => void resetAll()}>Reset all</Button>}
        </div>
      </SettingRow>
      {data.rows.map((row) => <ScalarRow key={row.key} row={row} project={!!project} models={models} data={data} onSet={(v) => (project ? setScalar(row.key, v) : void run(() => codeApi.putEnvDefaults({ [row.key]: v === undefined ? '' : String(v) } as never)))} />)}
      {project ? <ProjectLists data={data} put={put} /> : <p className="hint">Auto-pull, commit wording and the merge method are also set below under Worktrees and Pull requests. Pick a project to switch engines, MCP servers and skills for it.</p>}
      {(problem || err) && <Banner kind="error">{problem ?? err}</Banner>}
    </section>
  )
}

function ScalarRow({ row, project, models, data, onSet }: { row: ProjectRow; project: boolean; models: { value: string; label: string }[]; data: ProjectDefaultsView; onSet(v: ProjectValue | undefined): void }) {
  const k = row.key
  const own = row.source === 'project'
  const inh = inherited(row)
  const fromEnvOnly = !project && ['autoPull', 'mergeMethod', 'commitStyle', 'commitNotes', 'submodules'].includes(k) // these have their own rows below; here they are read-only
  const [notes, setNotes] = useState(String(row.value))
  useEffect(() => setNotes(String(row.value)), [row.value])
  const hint = project ? (own ? `Set for ${data.repo!.label}.` : `Following ${PROJECT_LAYER_LABELS[row.source].toLowerCase()}: ${showValue(k, row.value)}.`) : `Now: ${showValue(k, row.value)}.`
  const inheritLabel = `Inherit (${showValue(k, inh ?? PROJECT_BUILTIN[k])})`
  let control
  if (fromEnvOnly) control = <span className="hint">{showValue(k, row.value)}</span>
  else if (k === 'model' || k === 'fallbackModel') {
    const cur = String(mine(row, project) ?? '')
    const all = [...new Set([...models.map((m) => m.value), ...(cur ? [cur] : [])])].map((v): SelectOption => ({ value: v, label: models.find((m) => m.value === v)?.label ?? v }))
    const modelOpts: SelectOption[] = [{ value: '', label: project ? inheritLabel : k === 'model' ? 'The engine default' : 'None' } as SelectOption, ...all]
    control = <Combobox label={PROJECT_LABELS[k]} value={cur} options={modelOpts} onChange={(v) => onSet(v || undefined)} />
  } else if (k === 'commitNotes') {
    control = <textarea className="textarea" rows={2} maxLength={500} aria-label={PROJECT_LABELS[k]} placeholder={project ? 'Inherit' : 'None'} value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => { if (notes.trim() !== (own ? String(row.value) : '')) onSet(notes.trim() || undefined) }} />
  } else {
    const cur = String(mine(row, project) ?? '')
    const selOpts: SelectOption[] = [{ value: '', label: project ? inheritLabel : `Default (${showValue(k, PROJECT_BUILTIN[k])})` }, ...OPTS[k]!]
    control = <Select label={PROJECT_LABELS[k]} value={cur} options={selOpts} onChange={(v) => onSet(v === '' ? undefined : v === 'true' ? true : v === 'false' ? false : v)} />
  }
  return (
    <SettingRow setting={`coding.default-${k}`} label={PROJECT_LABELS[k]} desc={hint}>
      <div className="row gap">{control}<Chain row={row} />{(project ? own : row.source === 'environment' && !fromEnvOnly) && <Button variant="ghost" size="sm" icon="undo" aria-label={`Reset ${PROJECT_LABELS[k]}`} tip={project ? 'Inherit again' : 'Back to the built-in default'} onClick={() => onSet(undefined)} />}</div>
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
      {open && <Popover anchor={btn} onClose={() => setOpen(false)} role="dialog" label="Inheritance">
        <ol className="stack gap-1" aria-label="Inheritance chain">{row.chain.map((l) => <li key={l.layer}><b>{PROJECT_LAYER_LABELS[l.layer]}</b>: {l.value === undefined ? 'inherits' : showValue(row.key, l.value)}{l.layer === row.source ? ' (used)' : ''}</li>)}</ol>
      </Popover>}
    </>
  )
}

/** Engines, MCP servers and skills: lists a project can narrow or extend. */
function ProjectLists({ data, put }: { data: ProjectDefaultsView; put(d: CodeProjectDefaults): Promise<void> }) {
  const o = data.overrides
  const [name, setName] = useState('')
  const [cmd, setCmd] = useState('')
  const setEngine = (id: string, on: boolean) => { const e = { ...(o.engines ?? {}) } as Record<string, boolean>; if (on) delete e[id]; else e[id] = false; return put({ ...o, engines: e }) }
  const setMcp = (n: string, m: CodeProjectDefaults['mcp'] extends infer T ? T extends Record<string, infer V> ? V | undefined : never : never) => { const mcp = { ...(o.mcp ?? {}) }; if (m) mcp[n] = m; else delete mcp[n]; return put({ ...o, mcp }) }
  const setSkill = (n: string, on: boolean) => put({ ...o, disabledSkills: on ? (o.disabledSkills ?? []).filter((x) => x !== n) : [...new Set([...(o.disabledSkills ?? []), n])] })
  const added = Object.entries(o.mcp ?? {}).filter(([, m]) => m.command || m.url)
  const addServer = () => {
    const n = name.trim(), v = cmd.trim()
    if (!n || !v) return
    const m = /^https?:\/\//.test(v) ? { url: v } : { command: v.split(/\s+/)[0]!, args: v.split(/\s+/).slice(1) }
    void setMcp(n, m).then(() => { setName(''); setCmd('') })
  }
  return (
    <>
      <SettingRow setting="coding.project-engines" label="Engines for this project" desc="Switch an engine off to stop new sessions starting on it here. Running sessions finish.">
        <div className="stack gap-2">{data.engines.map((e) => <div key={e.id} className="row gap"><span className="grow">{e.label}</span><Switch checked={e.on} label={`${e.label} for ${data.repo!.label}`} onChange={(v) => void setEngine(e.id, v)} /></div>)}</div>
      </SettingRow>
      <SettingRow setting="coding.project-mcp" label="MCP servers for this project" desc="Switch off a server your Claude Code setup has, or add one only this project's sessions you start get. Added servers never reach Bot-started sessions.">
        <div className="stack gap-2">
          {data.mcp.length === 0 && added.length === 0 && <span className="hint">No MCP servers found for this folder.</span>}
          {data.mcp.map((n) => <div key={n} className="row gap"><span className="grow mono">{n}</span><Switch checked={o.mcp?.[n]?.enabled !== false} label={`${n} for ${data.repo!.label}`} onChange={(v) => void setMcp(n, v ? undefined : { enabled: false })} /></div>)}
          {added.map(([n, m]) => <div key={n} className="row gap"><span className="grow mono">{n}: {m.url ?? [m.command, ...(m.args ?? [])].join(' ')}</span><Button size="sm" variant="ghost" onClick={() => void setMcp(n, undefined)}>Remove</Button></div>)}
          <div className="row gap"><input aria-label="Server name" className="mono" placeholder="name" maxLength={64} value={name} onChange={(e) => setName(e.target.value)} /><input aria-label="Command or address" className="mono grow" placeholder="npx some-server, or https://…" maxLength={500} value={cmd} onChange={(e) => setCmd(e.target.value)} /><Button size="sm" disabled={!name.trim() || !cmd.trim()} onClick={addServer}>Add</Button></div>
        </div>
      </SettingRow>
      <SettingRow setting="coding.project-skills" label="Skills for this project" desc="Switch a skill off to hide it from this project's sessions.">
        <div className="stack gap-2">
          {data.skills.length === 0 && <span className="hint">No skills found.</span>}
          {data.skills.map((n) => <div key={n} className="row gap"><span className="grow mono">{n}</span><Switch checked={!(o.disabledSkills ?? []).includes(n)} label={`${n} for ${data.repo!.label}`} onChange={(v) => void setSkill(n, v)} /></div>)}
        </div>
      </SettingRow>
    </>
  )
}
