import type { CodeConfig } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { schemaPatch } from '../SchemaSettings'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Button, Select, Switch, type SelectOption } from '../../ui'
import { Combobox } from '../../ui/index'
import { tabApi } from './tab/api'
import { modelChoices } from './tab/claude'
import { useCodeConfig } from '../coding/hooks'
import { codeApi } from './api'
import { useFolderPicker } from './FolderBrowser'
import { useCodeMachines } from './useCodeMachines'

const MODES = [
  { value: 'repo', label: 'Inside the repo (.claude/worktrees)' },
  { value: 'folder', label: 'One folder for every repo' },
  { value: 'perRepo', label: 'A folder per repo' },
]
const FETCH = [{ value: '1', label: 'Every minute' }, { value: '5', label: 'Every 5 minutes (default)' }, { value: '15', label: 'Every 15 minutes' }, { value: '30', label: 'Every 30 minutes' }, { value: '60', label: 'Every hour' }, { value: '0', label: 'Never' }]
const STYLES = [
  { value: 'repo', label: "Follow the repository's recent commits (default)" },
  { value: 'conventional', label: 'Conventional Commits' },
]
const NAMING = [{ value: 'prefix', label: 'Fixed prefix (default)' }, { value: 'semantic', label: 'Semantic (feat/, fix/, ...)' }, { value: 'custom', label: 'Custom instructions' }]
const SUBMODULES = [{ value: 'recursive', label: 'Initialise recursively (default)' }, { value: 'top', label: 'Top level only' }, { value: 'skip', label: 'Skip' }]
const WORKTREE_KEYS = ['branchPrefix', 'worktreeLocation', 'worktreeFolder', 'autoCleanup', 'autoPull', 'fetchMinutes', 'commitStyle', 'commitNotes', 'workspace', 'followPrTemplate', 'writerModel', 'removeAgentCredits', 'worktreeSubmodules', 'branchNaming', 'branchNamingNotes'] as const

/** Carry the latest worktree settings into a whole-config save made from an older draft (ReposSettings), so it cannot undo them. */
export function keepWorktree(draft: CodeConfig, cur: CodeConfig): CodeConfig {
  const out = { ...draft }
  for (const k of WORKTREE_KEYS) { if (cur[k] === undefined) delete out[k]; else (out as Record<string, unknown>)[k] = cur[k] }
  out.repos = draft.repos.map((r) => { const c = cur.repos.find((x) => x.id === r.id); const { worktreeDir: _d, defaults: _f, ...rest } = r; return { ...rest, ...(c?.worktreeDir ? { worktreeDir: c.worktreeDir } : {}), ...(c?.defaults ? { defaults: c.defaults } : {}) } }) // project defaults save on their own route: a stale form must not undo them
  return out
}

/** Where session branches and worktrees go, and whether finished ones are removed. Each change saves at once through the whole-config route, on top of the latest stored config. */
export function WorktreeSettings() {
  const { config, reload } = useCodeConfig()
  const { machines } = useCodeMachines()
  const folder = useFolderPicker(machines.find((m) => m.server)) // worktrees are made by the server, on its own computer
  const [prefix, setPrefix] = useState('')
  const [notes, setNotes] = useState('')
  const [naming, setNaming] = useState('')
  const [models, setModels] = useState<SelectOption[]>([])
  useEffect(() => { void tabApi.engines().then((r) => setModels(r.engines.filter((e) => e.id === 'claude-code').flatMap((e) => modelChoices(e.id, null, e.models).filter((m) => m.id !== 'default').map((m): SelectOption => ({ value: m.id, label: m.label }))))).catch(() => {}) }, [])
  useEffect(() => { if (config) setNaming(config.branchNamingNotes ?? '') }, [config?.branchNamingNotes]) // eslint-disable-line react-hooks/exhaustive-deps
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { if (config) setNotes(config.commitNotes ?? '') }, [config?.commitNotes]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (config) setPrefix(config.branchPrefix ?? '') }, [config?.branchPrefix]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!config) return null
  const save = async (edit: (c: CodeConfig) => CodeConfig) => {
    setErr(null)
    try { await codeApi.putConfig(edit(await codeApi.config())) } catch (e) { setErr(errText(e)) }
    await reload()
  }
  const pick = async (apply: (c: CodeConfig, p: string) => CodeConfig) => {
    const p = await folder.pick()
    if (p) await save((c) => apply(c, p))
  }
  const mode = config.worktreeLocation ?? 'repo'
  const writerOpts: SelectOption[] = [{ value: '', label: 'Background model (default)' }, ...[...new Set([...models.map((m) => m.value), ...(config.writerModel ? [config.writerModel] : [])])].map((v): SelectOption => ({ value: v, label: models.find((m) => m.value === v)?.label ?? v }))]
  const commit = () => { const v = prefix.trim(); if (v !== (config.branchPrefix ?? '')) void save((c) => { const { branchPrefix: _b, ...rest } = c; return v ? { ...rest, branchPrefix: v } : rest }) }
  return (
    <section className="stack gap-3" aria-label="Worktrees">
      {folder.dialog}
      <h3 className="code-group">Worktrees</h3>
      <SettingRow setting="coding.branch-prefix" label="Branch prefix" desc="Added in front of the name of each session branch, like tabs/.">
        {(id) => <input id={id} className="mono" value={prefix} placeholder="None" maxLength={40} onChange={(e) => setPrefix(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit() }} />}
      </SettingRow>
      <SettingRow setting="coding.worktree-location" label="Worktree location" desc="Where each session's working copy is created.">
        <div className="stack gap-2">
          <Select label="Worktree location" value={mode} options={MODES} onChange={(v) => void save((c) => ({ ...c, worktreeLocation: v as CodeConfig['worktreeLocation'] }))} />
          {mode === 'folder' && (
            <div className="row gap"><span className="mono grow" data-testid="worktree-folder">{config.worktreeFolder ?? 'No folder chosen: the repo is used'}</span><Button type="button" size="sm" onClick={() => void pick((c, p) => ({ ...c, worktreeFolder: p }))}>Choose folder</Button></div>
          )}
          {mode === 'perRepo' && config.repos.map((r) => (
            <div key={r.id} className="row gap"><span className="grow"><b>{r.label}</b> <span className="mono">{r.worktreeDir ?? 'inside the repo'}</span></span><Button type="button" size="sm" onClick={() => void pick((c, p) => ({ ...c, repos: c.repos.map((x) => (x.id === r.id ? { ...x, worktreeDir: p } : x)) }))}>Choose folder</Button></div>
          ))}
          {mode === 'perRepo' && config.repos.length === 0 && <span className="hint">Add a repo first.</span>}
        </div>
      </SettingRow>
      <SettingRow setting="coding.worktree-cleanup" label="Clean up finished worktrees" desc="Remove a session's worktree once its pull request is merged or closed. Uncommitted or unpushed work is never removed.">
        <Switch checked={config.autoCleanup !== false} label="Clean up finished worktrees" onChange={(v) => void save((c) => ({ ...c, autoCleanup: v }))} />
      </SettingRow>
      <SettingRow setting="coding.auto-pull" label="Keep checkouts up to date" desc="Fast-forward a session's branch to origin when it is behind, but only when the checkout is clean, idle and has no commits of its own. Off by default.">
        <Switch checked={config.autoPull === true} label="Keep checkouts up to date" onChange={(v) => void save((c) => ({ ...c, autoPull: v }))} />
      </SettingRow>
      <SettingRow setting="coding.fetch-interval" label="Fetch from origin" desc="How often Tabs fetches each open session's branch in the background, so the Pull button and the behind count stay current. Fetching only reads; nothing in the checkout changes unless Keep checkouts up to date is on.">
        <Select label="Fetch from origin" value={String(config.fetchMinutes ?? 5)} options={FETCH} onChange={(v) => void save((c) => ({ ...c, fetchMinutes: Number(v) as CodeConfig['fetchMinutes'] }))} />
      </SettingRow>
      <SettingRow setting="coding.commit-style" label="Commit and PR wording" desc="How the Commit dialog words the commit message and the pull request title and description it writes.">
        <div className="stack gap-2">
          <Select label="Commit and PR wording" value={config.commitStyle ?? 'repo'} options={STYLES} onChange={(v) => void save((c) => ({ ...c, commitStyle: v as CodeConfig['commitStyle'] }))} />
          <textarea className="textarea" rows={2} maxLength={500} aria-label="Extra writing instructions" placeholder="Extra instructions (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => { const v = notes.trim(); if (v !== (config.commitNotes ?? '')) void save((c) => { const { commitNotes: _n, ...rest } = c; return v ? { ...rest, commitNotes: v } : rest }) }} />
        </div>
      </SettingRow>
      <SettingRow setting="coding.branch-naming" label="Branch naming" desc="Fixed uses the prefix above. Semantic lets the background model pick feat/, fix/, docs/ and so on from the task. Custom follows your instructions. If the model fails, the fixed prefix is used.">
        <div className="stack gap-2">
          <Select label="Branch naming" value={config.branchNaming ?? 'prefix'} options={NAMING} onChange={(v) => void save((c) => ({ ...c, branchNaming: v as CodeConfig['branchNaming'] }))} />
          {config.branchNaming === 'custom' && <textarea className="textarea" rows={2} maxLength={500} aria-label="Branch naming instructions" placeholder="For example: ticket-123/ for work on a ticket, else team/" value={naming} onChange={(e) => setNaming(e.target.value)} onBlur={() => { const v = naming.trim(); if (v !== (config.branchNamingNotes ?? '')) void save((c) => { const { branchNamingNotes: _n, ...rest } = c; return v ? { ...rest, branchNamingNotes: v } : rest }) }} />}
        </div>
      </SettingRow>
      <SettingRow setting="coding.submodules" label="Submodules in new worktrees" desc="What happens to a repository's submodules when a session gets its own worktree. Skip it for repositories with heavy nested submodules.">
        <Select label="Submodules in new worktrees" value={config.worktreeSubmodules ?? 'recursive'} options={SUBMODULES} onChange={(v) => void save((c) => ({ ...c, worktreeSubmodules: v as CodeConfig['worktreeSubmodules'] }))} />
      </SettingRow>
      <SettingRow setting="coding.pr-templates" label="Follow pull request templates" desc="When the repository has a pull request template, the written description fills in its sections.">
        <Switch checked={config.followPrTemplate !== false} label="Follow pull request templates" onChange={(v) => void save((c) => ({ ...c, followPrTemplate: v }))} />
      </SettingRow>
      <SettingRow setting="coding.writer-model" label="Model that writes commits and PRs" desc="Which model words commit messages and pull request text. Default is the background model.">
        <Combobox label="Writer model" value={config.writerModel ?? ''} options={writerOpts} onChange={(v) => void save((c) => { const { writerModel: _w, ...rest } = c; return v ? { ...rest, writerModel: v } : rest })} />
      </SettingRow>
      <SettingRow setting="coding.agent-credits" label="Remove agent credits when merging" desc="On the Pull requests page, a squash merge drops recognised agent co-author and generated-by lines from its message. Human co-authors stay.">
        <Switch checked={config.removeAgentCredits === true} label="Remove agent credits when merging" onChange={(v) => void save((c) => ({ ...c, removeAgentCredits: v }))} />
      </SettingRow>
      <GlobalSetup />
      <DiffSettings />
      {err && <Banner kind="error">{err}</Banner>}
    </section>
  )
}

/** Off by default: coding sessions use only the project's own Claude Code setup. Stored as the plugin's `globalSetup` setting. */
function GlobalSetup() {
  const [on, setOn] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { void api.settings().then((s) => setOn(s.plugins?.['claude-code']?.globalSetup === true)).catch(() => {}) }, [])
  const set = async (v: boolean) => {
    setErr(null)
    try { const s = await api.patchSettings(schemaPatch('claude-code', 'globalSetup', v)); setOn(s.plugins?.['claude-code']?.globalSetup === true) } catch (e) { setErr(errText(e)) }
  }
  return (
    <>
      <SettingRow setting="coding.global-setup" label="Use my global Claude Code setup" desc="Off: coding sessions use only the project's own Claude Code setup (project MCP servers are not loaded either). On: they also load your user-level settings, MCP servers, plugins and CLAUDE.md, and re-apply your user-level permission rules and hooks. Your Claude login works either way.">
        <Switch checked={on} label="Use my global Claude Code setup" onChange={(v) => void set(v)} />
      </SettingRow>
      {err && <Banner kind="error">{err}</Banner>}
    </>
  )
}

const CTX_OPTIONS = ['3', '10', '25', '100'].map((v) => ({ value: v, label: `${v} lines` }))
const DIFF_TOGGLES = [
  ['coding.diff-wrap', 'diffWrap', 'Wrap long lines in diffs', 'Off: a long line scrolls sideways.'],
  ['coding.diff-whitespace', 'diffIgnoreWs', 'Hide whitespace changes in diffs', 'On: a re-indented line is left out of the diff.'],
  ['coding.diff-hide-tests', 'diffHideTests', 'Hide test files in diffs', 'On: test files are folded into a "hidden" line (the Diff view can show them again).'],
  ['coding.diff-colorblind', 'diffColorblind', 'Colour-blind colours in diffs', 'Blue and orange instead of green and red.'],
] as const
/** What the Diff view starts with. The view keeps its own toolbar choices in this browser, and those win once made. Stored as the plugin's diff* settings. */
function DiffSettings() {
  const [vals, setVals] = useState<Record<string, unknown>>({})
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { void api.settings().then((s) => setVals(s.plugins?.['claude-code'] ?? {})).catch(() => {}) }, [])
  const set = async (key: string, v: unknown) => {
    setErr(null)
    try { const s = await api.patchSettings(schemaPatch('claude-code', key, v)); setVals(s.plugins?.['claude-code'] ?? {}) } catch (e) { setErr(errText(e)) }
  }
  return (
    <>
      <SettingRow setting="coding.diff-layout" label="Diff layout" desc="Stacked is one column; Split shows old and new side by side when the pane is wide enough.">
        <Select label="Diff layout" value={vals.diffLayout === 'split' ? 'split' : 'stacked'} options={[{ value: 'stacked', label: 'Stacked' }, { value: 'split', label: 'Split' }]} onChange={(v) => void set('diffLayout', v)} />
      </SettingRow>
      <SettingRow setting="coding.diff-context" label="Lines around each change" desc="Unchanged lines shown above and below a change.">
        <Select label="Lines around each change" value={typeof vals.diffContext === 'string' ? vals.diffContext : '3'} options={CTX_OPTIONS} onChange={(v) => void set('diffContext', v)} />
      </SettingRow>
      {DIFF_TOGGLES.map(([id, key, label, desc]) => (
        <SettingRow key={id} setting={id} label={label} desc={desc}>
          <Switch checked={vals[key] === true} label={label} onChange={(v) => void set(key, v)} />
        </SettingRow>
      ))}
      {err && <Banner kind="error">{err}</Banner>}
    </>
  )
}
