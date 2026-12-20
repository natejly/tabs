import type { CodeCleanupReport, CodeCleanupRules, CodeConfig, CodeRepo } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { schemaPatch } from '../SchemaSettings'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Button, Select, Switch } from '../../ui'
import { ModelField } from '../../components/ModelSelect'
import { useCodeConfig } from '../coding/hooks'
import { codeApi } from './api'
import { useFolderPicker } from './FolderBrowser'
import { useCodeMachines } from './useCodeMachines'

const MODES = [
  { value: 'repo', label: 'Inside the repo (.claude/worktrees)' },
  { value: 'folder', label: 'One folder for every repo' },
  { value: 'perRepo', label: 'A folder per repo' },
]
const FETCH = [{ value: '10', label: 'Every 10 seconds' }, { value: '30', label: 'Every 30 seconds (default)' }, { value: '60', label: 'Every minute' }, { value: '300', label: 'Every 5 minutes' }, { value: '900', label: 'Every 15 minutes' }, { value: '1800', label: 'Every 30 minutes' }, { value: '3600', label: 'Every hour' }, { value: '0', label: 'Never' }]
const STYLES = [
  { value: 'repo', label: "Follow the repository's recent commits (default)" },
  { value: 'conventional', label: 'Conventional Commits' },
]
const DELETE_MODES = [{ value: 'ask', label: 'Ask each time' }, { value: 'always', label: 'Remove it' }, { value: 'never', label: 'Keep it' }]
const SUBMODULES = [{ value: 'recursive', label: 'Check out all, nested too (default)' }, { value: 'top', label: 'Top level only' }, { value: 'skip', label: 'Skip them' }]
const KEEP = [{ value: 'uncommitted', label: 'Any uncommitted change or new file (default)' }, { value: 'files', label: 'Any local file, ignored ones too' }, { value: 'tracked', label: 'Only edited tracked files (new untracked files are deleted)' }]
const SCOPES = [{ value: 'inherit', label: 'Follow the general rules' }, { value: 'off', label: 'Never clean up' }, { value: 'custom', label: 'Its own rules' }]
const REPO_KEYS = ['worktreeDir', 'cleanup', 'sparsePaths', 'defaults'] as const // defaults: project defaults save on their own route, a stale form must not undo them
const OFF: CodeCleanupRules = { enabled: false }
const bytesText = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`)

const NAMING = [
  { value: 'static', label: 'Prefix and the task title (default)' },
  { value: 'semantic', label: 'Add feat/, fix/ ... chosen by the background model' },
  { value: 'custom', label: 'Named by the model from my instructions' },
]

const WORKTREE_KEYS = ['writerModel', 'reviewModel', 'reviewNotes', 'branchNaming', 'branchNotes', 'branchPrefix', 'worktreeLocation', 'worktreeFolder', 'autoCleanup', 'cloneHostFolders', 'autoPull', 'fetchMinutes', 'fetchSeconds', 'commitStyle', 'commitNotes', 'followPrTemplate', 'removeAgentCredits', 'deleteWorktreeWithThread', 'cleanup', 'captureRetentionDays', 'logRetentionDays', 'worktreeSubmodules', 'fastWorktree'] as const
/** Carry the latest worktree settings into a whole-config save made from an older draft (ReposSettings), so it cannot undo them. */
export function keepWorktree(draft: CodeConfig, cur: CodeConfig): CodeConfig {
  const out = { ...draft }
  for (const k of WORKTREE_KEYS) { if (cur[k] === undefined) delete out[k]; else (out as Record<string, unknown>)[k] = cur[k] }
  out.repos = draft.repos.map((r) => {
    const now = cur.repos.find((x) => x.id === r.id)
    const rest = { ...r } as Record<string, unknown>
    for (const k of REPO_KEYS) { delete rest[k]; if (now?.[k] !== undefined) rest[k] = now[k] }
    return rest as unknown as CodeRepo
  })
  return out
}

/** Where session branches and worktrees go, and whether finished ones are removed. Each change saves at once through the whole-config route, on top of the latest stored config. */
export function WorktreeSettings() {
  const { config, reload } = useCodeConfig()
  const { machines } = useCodeMachines()
  const folder = useFolderPicker(machines.find((m) => m.server)) // worktrees are made by the server, on its own computer
  const [prefix, setPrefix] = useState('')
  const [bnotes, setBnotes] = useState('')
  const [notes, setNotes] = useState('')
  const [rnotes, setRnotes] = useState('')
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { if (config) setBnotes(config.branchNotes ?? '') }, [config?.branchNotes]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (config) setRnotes(config.reviewNotes ?? '') }, [config?.reviewNotes]) // eslint-disable-line react-hooks/exhaustive-deps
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
      <SettingRow setting="coding.worktree-delete" label="Delete worktree with its session" desc="When you delete a session, also remove its worktree and branch. Only when nothing would be lost: changes, unpushed commits or another session in it keep it.">
        <Select label="Delete worktree with its session" value={config.deleteWorktreeWithThread ?? 'ask'} options={DELETE_MODES} onChange={(v) => void save((c) => ({ ...c, deleteWorktreeWithThread: v as CodeConfig['deleteWorktreeWithThread'] }))} />
      </SettingRow>
      <SettingRow setting="coding.cleanup" label="Automatic worktree cleanup" desc="Off by default. Runs at startup, when you change a rule and every hour. Removes a session's worktree by rule; it never removes one that is running, shared, has changes or unpushed commits." block>
        <RulesEditor rules={config.cleanup ?? OFF} onChange={(r) => void save((c) => ({ ...c, cleanup: r }))} />
      </SettingRow>
      <SettingRow setting="coding.cleanup-repo" label="Per-project cleanup and sparse checkout" desc="A project can follow the general rules, never clean up, or use its own. Sparse checkout lists the folders a new worktree of it checks out (comma separated, empty = everything)." block>
        <div className="stack gap-3">
          {config.repos.filter((r) => r.vcs !== 'none').map((r) => <RepoWorktree key={r.id} repo={r} save={(f) => void save((c) => ({ ...c, repos: c.repos.map((x) => (x.id === r.id ? f(x) : x)) }))} />)}
          {config.repos.length === 0 && <span className="hint">Add a project first.</span>}
        </div>
      </SettingRow>
      <SettingRow setting="coding.retention" label="Keep captures and logs for" desc="Days to keep browser captures and rotated server logs before the cleanup deletes them. 0 keeps them.">
        <div className="row gap">
          <DaysInput label="Captures (days)" value={config.captureRetentionDays} onCommit={(v) => void save((c) => ({ ...c, captureRetentionDays: v }))} />
          <DaysInput label="Logs (days)" value={config.logRetentionDays} onCommit={(v) => void save((c) => ({ ...c, logRetentionDays: v }))} />
        </div>
      </SettingRow>
      <CleanNow />
      <SettingRow setting="coding.clone-host-folders" label="Clone into host folders" desc="Put cloned projects in host/owner/repo folders under the projects folder, like github.com/owner/repo, instead of one flat folder. Off by default.">
        <Switch checked={config.cloneHostFolders === true} label="Clone into host folders" onChange={(v) => void save((c) => ({ ...c, cloneHostFolders: v }))} />
      </SettingRow>
      <SettingRow setting="coding.auto-pull" label="Keep checkouts up to date" desc="Fast-forward a session's branch to origin when it is behind, but only when the checkout is clean, idle and has no commits of its own. Off by default.">
        <Switch checked={config.autoPull === true} label="Keep checkouts up to date" onChange={(v) => void save((c) => ({ ...c, autoPull: v }))} />
      </SettingRow>
      <SettingRow setting="coding.fetch-interval" label="Fetch from origin" desc="How often Tabs fetches each open session's branch in the background, so the Pull button and the behind count stay current. Fetching only reads; nothing in the checkout changes unless Keep checkouts up to date is on.">
        <Select label="Fetch from origin" value={String(config.fetchSeconds ?? (config.fetchMinutes !== undefined ? config.fetchMinutes * 60 : 30))} options={FETCH} onChange={(v) => void save((c) => ({ ...c, fetchMinutes: undefined, fetchSeconds: Number(v) as CodeConfig['fetchSeconds'] }))} />
      </SettingRow>
      <SettingRow setting="coding.commit-style" label="Commit and PR wording" desc="How the Commit dialog words the commit message and the pull request title and description it writes.">
        <div className="stack gap-2">
          <Select label="Commit and PR wording" value={config.commitStyle ?? 'repo'} options={STYLES} onChange={(v) => void save((c) => ({ ...c, commitStyle: v as CodeConfig['commitStyle'] }))} />
          <textarea className="textarea" rows={2} maxLength={500} aria-label="Extra writing instructions" placeholder="Extra instructions (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => { const v = notes.trim(); if (v !== (config.commitNotes ?? '')) void save((c) => { const { commitNotes: _n, ...rest } = c; return v ? { ...rest, commitNotes: v } : rest }) }} />
        </div>
      </SettingRow>
      <SettingRow setting="coding.writer-model" label="Commit and PR writer model" desc="The model that writes commit messages, pull request text and branch names. The background model when unset.">
        <ModelField label="Commit and PR writer model" value={config.writerModel ?? ''} none="Background model (default)" onChange={(v) => void save((c) => { const { writerModel: _w, ...rest } = c; return v ? { ...rest, writerModel: v } : rest })} />
      </SettingRow>
      <SettingRow setting="coding.review-guide" label="Review guide model and instructions" desc="The model that writes a session's review guide when you press Write guide, and extra instructions for it. The background model when unset.">
        <div className="stack gap-2">
          <ModelField label="Review guide model" value={config.reviewModel ?? ''} none="Background model (default)" onChange={(v) => void save((c) => { const { reviewModel: _r, ...rest } = c; return v ? { ...rest, reviewModel: v } : rest })} />
          <textarea className="textarea" rows={2} maxLength={500} aria-label="Review guide instructions" placeholder="Extra instructions (optional), for example: focus on security" value={rnotes} onChange={(e) => setRnotes(e.target.value)} onBlur={() => { const v = rnotes.trim(); if (v !== (config.reviewNotes ?? '')) void save((c) => { const { reviewNotes: _n, ...rest } = c; return v ? { ...rest, reviewNotes: v } : rest }) }} />
        </div>
      </SettingRow>
      <SettingRow setting="coding.branch-naming" label="Branch naming" desc="How a new session branch is named. A model-written name needs the background model and falls back to the prefix and title.">
        <div className="stack gap-2">
          <Select label="Branch naming" value={config.branchNaming ?? 'static'} options={NAMING} onChange={(v) => void save((c) => ({ ...c, branchNaming: v as CodeConfig['branchNaming'] }))} />
          {config.branchNaming === 'custom' && <textarea className="textarea" rows={2} maxLength={500} aria-label="Branch naming instructions" placeholder="Naming instructions, for example: include the ticket number" value={bnotes} onChange={(e) => setBnotes(e.target.value)} onBlur={() => { const v = bnotes.trim(); if (v !== (config.branchNotes ?? '')) void save((c) => { const { branchNotes: _n, ...rest } = c; return v ? { ...rest, branchNotes: v } : rest }) }} />}
        </div>
      </SettingRow>
      <SettingRow setting="coding.submodules" label="Submodules in new worktrees" desc="What happens to a repository's submodules when a session gets its own worktree. Skip it for repositories with heavy nested submodules.">
        <Select label="Submodules in new worktrees" value={config.worktreeSubmodules ?? 'recursive'} options={SUBMODULES} onChange={(v) => void save((c) => ({ ...c, worktreeSubmodules: v as CodeConfig['worktreeSubmodules'] }))} />
      </SettingRow>
      <SettingRow setting="coding.fast-worktree" label="Fast worktree checkout (Labs)" desc="macOS only. A new worktree is filled by an instant copy-on-write copy of a cached checkout of the same commit instead of a full checkout. Falls back to the normal checkout across drives, for sparse checkouts, submodules and LFS repositories.">
        <Switch checked={config.fastWorktree === true} label="Fast worktree checkout" onChange={(v) => void save((c) => ({ ...c, fastWorktree: v }))} />
      </SettingRow>
      <SettingRow setting="coding.pr-templates" label="Follow pull request templates" desc="When the repository has a pull request template, the written description fills in its sections.">
        <Switch checked={config.followPrTemplate !== false} label="Follow pull request templates" onChange={(v) => void save((c) => ({ ...c, followPrTemplate: v }))} />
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

/** A whole number of days; 0 or empty = off. Saves on blur or Enter. */
function DaysInput({ label, value, onCommit }: { label: string; value: number | undefined; onCommit: (v: number | undefined) => void }) {
  const [v, setV] = useState(String(value ?? ''))
  useEffect(() => setV(String(value ?? '')), [value])
  const commit = () => { const n = Math.max(0, Math.min(3650, Math.trunc(Number(v) || 0))); if (n !== (value ?? 0)) onCommit(n || undefined) }
  return <input className="mono" type="number" min={0} max={3650} aria-label={label} placeholder={label} value={v} style={{ width: 120 }} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit() }} />
}

/** The cleanup rules: each is one row of a small form. */
function RulesEditor({ rules, onChange }: { rules: CodeCleanupRules; onChange: (r: CodeCleanupRules) => void }) {
  const set = (p: Partial<CodeCleanupRules>) => onChange({ ...rules, ...p })
  return (
    <div className="stack gap-2">
      <Switch checked={rules.enabled} label="Clean up worktrees automatically" onChange={(v) => set({ enabled: v })} />
      {rules.enabled && (
        <>
          <div className="row gap"><span className="grow">Delete after this many inactive days</span><DaysInput label="Inactive days" value={rules.inactiveDays} onCommit={(v) => set({ inactiveDays: v })} /></div>
          <div className="row gap"><span className="grow">Delete this many days after it is settled</span><DaysInput label="Days after settled" value={rules.settledDays} onCommit={(v) => set({ settledDays: v })} /></div>
          <div className="row gap"><span className="grow">Delete when its pull request is merged</span><Switch checked={rules.onMerged === true} label="When its pull request is merged" onChange={(v) => set({ onMerged: v })} /></div>
          <div className="row gap"><span className="grow">Delete when it has no commits of its own</span><Switch checked={rules.noCommits === true} label="When it has no commits of its own" onChange={(v) => set({ noCommits: v })} /></div>
          <div className="row gap"><span className="grow">Keep worktrees that hold</span><Select label="Keep worktrees that hold" value={rules.keep ?? 'uncommitted'} options={KEEP} onChange={(v) => set({ keep: v as CodeCleanupRules['keep'] })} /></div>
        </>
      )}
    </div>
  )
}

/** One project's cleanup override and sparse folders. */
function RepoWorktree({ repo, save }: { repo: CodeRepo; save: (f: (r: CodeRepo) => CodeRepo) => void }) {
  const scope = repo.cleanup === 'off' ? 'off' : repo.cleanup ? 'custom' : 'inherit'
  const [sparse, setSparse] = useState((repo.sparsePaths ?? []).join(', '))
  const commit = () => {
    const list = sparse.split(',').map((x) => x.trim()).filter(Boolean)
    if (list.join(',') !== (repo.sparsePaths ?? []).join(',')) save((r) => { const { sparsePaths: _s, ...rest } = r; return list.length ? { ...rest, sparsePaths: list } : rest })
  }
  return (
    <div className="stack gap-2" data-testid={`wt-repo-${repo.id}`}>
      <div className="row gap"><b className="grow">{repo.label}</b>
        <Select label={`${repo.label} cleanup`} value={scope} options={SCOPES} onChange={(v) => save((r) => { const { cleanup: _c, ...rest } = r; return v === 'off' ? { ...rest, cleanup: 'off' } : v === 'custom' ? { ...rest, cleanup: { enabled: true } } : rest })} />
      </div>
      {scope === 'custom' && typeof repo.cleanup === 'object' && <RulesEditor rules={repo.cleanup} onChange={(r) => save((x) => ({ ...x, cleanup: r }))} />}
      <input className="mono" aria-label={`${repo.label} sparse checkout folders`} placeholder="Sparse checkout folders, e.g. packages/app, docs" value={sparse} onChange={(e) => setSparse(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit() }} />
    </div>
  )
}

/** "Delete now": preview what the rules would remove, run them, and read the last report (removed, kept and why, orphaned). */
function CleanNow() {
  const [rep, setRep] = useState<CodeCleanupReport | null>(null)
  const [busy, setBusy] = useState<'dry' | 'run' | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { void codeApi.cleanupReport().then(setRep).catch(() => {}) }, [])
  const run = async (dry: boolean) => { setBusy(dry ? 'dry' : 'run'); setErr(null); try { setRep(await codeApi.cleanupRun(dry)) } catch (e) { setErr(errText(e)) } finally { setBusy(null) } }
  return (
    <SettingRow setting="coding.cleanup-now" label="Clean up now" desc="Runs the rules above once. Preview lists what they would remove and removes nothing." block>
      <div className="stack gap-2">
        <div className="row gap">
          <Button type="button" size="sm" loading={busy === 'dry'} onClick={() => void run(true)}>Preview</Button>
          <Button type="button" size="sm" variant="danger" loading={busy === 'run'} onClick={() => void run(false)} data-testid="wt-clean-now">Delete now</Button>
        </div>
        {err && <Banner kind="error">{err}</Banner>}
        {rep && (
          <div className="stack gap-1" data-testid="wt-report">
            <span className="hint">{rep.dryRun ? 'Preview' : 'Last run'} {new Date(rep.at).toLocaleString()}: {rep.removed.length} {rep.dryRun ? 'would be removed' : 'removed'}, {rep.kept.length} kept, {rep.orphaned.length} not tracked, {rep.failed.length} failed. {bytesText(rep.bytes)} {rep.dryRun ? 'to recover' : 'recovered'}{rep.files.captures + rep.files.logs ? `; ${rep.files.captures} captures and ${rep.files.logs} logs deleted` : ''}.</span>
            {rep.removed.map((r) => <span key={r.id} className="mono">Removed {r.path}: {r.rule}</span>)}
            {rep.kept.map((r) => <span key={r.id} className="mono">Kept {r.path}: {r.why}</span>)}
            {rep.orphaned.map((r) => <span key={r.path} className="mono">No session owns {r.path}{r.branch ? ` (${r.branch})` : ''}</span>)}
            {rep.failed.map((r) => <span key={r.path} className="mono">Failed {r.path}: {r.why}</span>)}
          </div>
        )}
      </div>
    </SettingRow>
  )
}

const CTX_OPTIONS = ['3', '10', '25', '100'].map((v) => ({ value: v, label: `${v} lines` }))
const DIFF_TOGGLES = [
  ['coding.file-wrap', 'fileWrap', 'Word wrap in the file viewer', 'On: a long line wraps in Files. Off: it scrolls sideways.'],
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
      <SettingRow setting="coding.proactive-panels" label="Open panels proactively" desc="Opens Diff when a turn finishes with edits, Pull request when one is opened, and a subagent's timeline when it starts, in the background. A panel you picked meanwhile is left alone.">
        <Switch checked={vals.proactivePanels === true} label="Open panels proactively" onChange={(v) => void set('proactivePanels', v)} />
      </SettingRow>
      <SettingRow setting="coding.diff-layout" label="Diff layout" desc="Stacked is one column; Split shows old and new side by side when the pane is wide enough.">
        <Select label="Diff layout" value={vals.diffLayout === 'split' ? 'split' : 'stacked'} options={[{ value: 'stacked', label: 'Stacked' }, { value: 'split', label: 'Split' }]} onChange={(v) => void set('diffLayout', v)} />
      </SettingRow>
      <SettingRow setting="coding.diff-context" label="Lines around each change" desc="Unchanged lines shown above and below a change.">
        <Select label="Lines around each change" value={typeof vals.diffContext === 'string' ? vals.diffContext : '3'} options={CTX_OPTIONS} onChange={(v) => void set('diffContext', v)} />
      </SettingRow>
      {DIFF_TOGGLES.map(([id, key, label, desc]) => (
        <SettingRow key={id} setting={id} label={label} desc={desc}>
          <Switch checked={vals[key] === undefined ? key === 'fileWrap' : vals[key] === true} label={label} onChange={(v) => void set(key, v)} />
        </SettingRow>
      ))}
      {err && <Banner kind="error">{err}</Banner>}
    </>
  )
}
