import type { CodeCleanupReport, CodeCleanupRules, CodeConfig, CodeRepo } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { schemaPatch } from '../SchemaSettings'
import { SettingRow } from '../../pages/settingRow'
import { askConfirm, Banner, Button, Select, Switch } from '../../ui'
import { ModelField } from '../../components/ModelSelect'
import { codeApi } from './api'
import { useSavedConfig } from './codeConfig'
import { useFolderPicker } from './FolderBrowser'
import { useCodeMachines } from './useCodeMachines'
import { viewSettingChanged } from './viewPrefs'
import { t } from '../../../../shared/i18n'

const MODES = [
  { value: 'repo', get label() { return t('Inside the repo (.claude/worktrees)') } },
  { value: 'folder', get label() { return t('One folder for every repo') } },
  { value: 'perRepo', get label() { return t('A folder per repo') } },
]
const FETCH = [{ value: '10', get label() { return t('Every 10 seconds') } }, { value: '30', get label() { return t('Every 30 seconds (default)') } }, { value: '60', get label() { return t('Every minute') } }, { value: '300', get label() { return t('Every 5 minutes') } }, { value: '900', get label() { return t('Every 15 minutes') } }, { value: '1800', get label() { return t('Every 30 minutes') } }, { value: '3600', get label() { return t('Every hour') } }, { value: '0', get label() { return t('Never') } }]
const STYLES = [
  { value: 'repo', get label() { return t('Follow the repository\'s recent commits (default)') } },
  { value: 'conventional', get label() { return t('Conventional Commits') } },
]
const DELETE_MODES = [{ value: 'ask', get label() { return t('Ask each time') } }, { value: 'always', get label() { return t('Remove it') } }, { value: 'never', get label() { return t('Keep it') } }]
const SUBMODULES = [{ value: 'recursive', get label() { return t('Check out all, nested too (default)') } }, { value: 'top', get label() { return t('Top level only') } }, { value: 'skip', get label() { return t('Skip them') } }]
const KEEP = [{ value: 'uncommitted', get label() { return t('Any uncommitted change or new file (default)') } }, { value: 'files', get label() { return t('Any local file, ignored ones too') } }, { value: 'tracked', get label() { return t('Only edited tracked files (new untracked files are deleted)') } }]
const SCOPES = [{ value: 'inherit', get label() { return t('Follow the general rules') } }, { value: 'off', get label() { return t('Never clean up') } }, { value: 'custom', get label() { return t('Its own rules') } }]
const OFF: CodeCleanupRules = { enabled: false }
const bytesText = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`)

const NAMING = [
  { value: 'static', get label() { return t('Prefix and the task title (default)') } },
  { value: 'semantic', get label() { return t('Add feat/, fix/ ... chosen by the background model') } },
  { value: 'custom', get label() { return t('Named by the model from my instructions') } },
]

/** A text box that keeps what is typed and saves it on blur (and Enter, for one line). */
export function SavedText({ value, onSave, area, ...rest }: { value: string; onSave(v: string): void; area?: boolean; className?: string; placeholder?: string; maxLength?: number; id?: string; 'aria-label'?: string; disabled?: boolean; rows?: number; spellCheck?: boolean }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  const commit = () => { if (v !== value) onSave(v) }
  return area
    ? <textarea {...rest} value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} />
    : <input {...rest} value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit() }} />
}

/** Sets or drops one optional text key of the config. */
const withText = <K extends 'branchPrefix' | 'branchNotes' | 'commitNotes' | 'reviewNotes' | 'writerModel' | 'reviewModel' | 'cliPath'>(k: K, v: string) => (c: CodeConfig): CodeConfig => {
  const { [k]: _old, ...rest } = c
  return (v.trim() ? { ...rest, [k]: v.trim() } : rest) as CodeConfig
}
export { withText }

const patchRepo = (id: string, f: (r: CodeRepo) => CodeRepo) => (c: CodeConfig): CodeConfig => ({ ...c, repos: c.repos.map((x) => (x.id === id ? f(x) : x)) })

/** Removing finished worktrees: the everyday rows. */
export function WorktreeRows() {
  const { config, err, save } = useSavedConfig()
  if (!config) return null
  const rules = config.cleanup ?? OFF
  return (
    <>
      <SettingRow setting="coding.worktree-cleanup" label={t('Clean up finished worktrees')} desc={t('Removed once its pull request merges or closes. Unsaved work is never removed.')}>
        <Switch checked={config.autoCleanup !== false} label={t('Clean up finished worktrees')} onChange={(v) => void save((c) => ({ ...c, autoCleanup: v }))} />
      </SettingRow>
      <SettingRow setting="coding.worktree-delete" label={t('Delete worktree with its session')} desc={t('Also removes the branch, only when nothing would be lost.')}>
        <Select label={t('Delete worktree with its session')} value={config.deleteWorktreeWithThread ?? 'ask'} options={DELETE_MODES} onChange={(v) => void save((c) => ({ ...c, deleteWorktreeWithThread: v as CodeConfig['deleteWorktreeWithThread'] }))} />
      </SettingRow>
      <SettingRow setting="coding.cleanup" label={t('Clean up idle worktrees')} desc={t('Remove old worktrees by rule. Never ones with unsaved work.')}>
        <Switch checked={rules.enabled} label={t('Clean up idle worktrees')} onChange={(v) => void save((c) => ({ ...c, cleanup: { ...(c.cleanup ?? OFF), enabled: v } }))} />
      </SettingRow>
      {rules.enabled && <div><RulesEditor rules={rules} onChange={(r) => void save((c) => ({ ...c, cleanup: r }))} /></div>}
      <CleanNow />
      {err && <Banner kind="error">{err}</Banner>}
    </>
  )
}

/** Commit wording, pulling and pull request templates. */
export function CommitRows() {
  const { config, err, save } = useSavedConfig()
  if (!config) return null
  return (
    <>
      <SettingRow setting="coding.commit-style" label={t('Commit and PR wording')} desc={t('How commit messages and pull request text are written.')}>
        <div className="stack gap-2">
          <Select label={t('Commit and PR wording')} value={config.commitStyle ?? 'repo'} options={STYLES} onChange={(v) => void save((c) => ({ ...c, commitStyle: v as CodeConfig['commitStyle'] }))} />
          <SavedText area className="textarea" rows={2} maxLength={500} aria-label={t('Extra writing instructions')} placeholder={t('Extra instructions (optional)')} value={config.commitNotes ?? ''} onSave={(v) => void save(withText('commitNotes', v))} />
        </div>
      </SettingRow>
      <SettingRow setting="coding.auto-pull" label={t('Keep checkouts up to date')} desc={t('Pulls new commits when the checkout is clean and idle.')}>
        <Switch checked={config.autoPull === true} label={t('Keep checkouts up to date')} onChange={(v) => void save((c) => ({ ...c, autoPull: v }))} />
      </SettingRow>
      <SettingRow setting="coding.pr-templates" label={t('Follow pull request templates')} desc={t('Fills in the sections of the repository\'s template.')}>
        <Switch checked={config.followPrTemplate !== false} label={t('Follow pull request templates')} onChange={(v) => void save((c) => ({ ...c, followPrTemplate: v }))} />
      </SettingRow>
      {err && <Banner kind="error">{err}</Banner>}
    </>
  )
}

/** Branch names and where worktrees go: rarely changed. */
export function BranchRows() {
  const { config, err, save } = useSavedConfig()
  const { machines } = useCodeMachines()
  const folder = useFolderPicker(machines.find((m) => m.server)) // worktrees are made by the server, on its own computer
  if (!config) return null
  const pick = async (apply: (c: CodeConfig, p: string) => CodeConfig) => {
    const p = await folder.pick()
    if (p) await save((c) => apply(c, p))
  }
  const mode = config.worktreeLocation ?? 'repo'
  return (
    <>
      {folder.dialog}
      <SettingRow setting="coding.branch-prefix" label={t('Branch prefix')} desc={t('Put in front of each session branch name, like tabs/.')}>
        {(id) => <SavedText id={id} className="mono" value={config.branchPrefix ?? ''} placeholder={t('None')} maxLength={40} onSave={(v) => void save(withText('branchPrefix', v))} />}
      </SettingRow>
      <SettingRow setting="coding.branch-naming" label={t('Branch naming')} desc={t('How a new session branch is named.')}>
        <div className="stack gap-2">
          <Select label={t('Branch naming')} value={config.branchNaming ?? 'static'} options={NAMING} onChange={(v) => void save((c) => ({ ...c, branchNaming: v as CodeConfig['branchNaming'] }))} />
          {config.branchNaming === 'custom' && <SavedText area className="textarea" rows={2} maxLength={500} aria-label={t('Branch naming instructions')} placeholder={t('Naming instructions, for example: include the ticket number')} value={config.branchNotes ?? ''} onSave={(v) => void save(withText('branchNotes', v))} />}
        </div>
      </SettingRow>
      <SettingRow setting="coding.worktree-location" label={t('Worktree location')} desc={t('Where each session\'s working copy is created.')}>
        <div className="stack gap-2">
          <Select label={t('Worktree location')} value={mode} options={MODES} onChange={(v) => void save((c) => ({ ...c, worktreeLocation: v as CodeConfig['worktreeLocation'] }))} />
          {mode === 'folder' && (
            <div className="row gap"><span className="mono grow" data-testid="worktree-folder">{config.worktreeFolder ?? t('No folder chosen: the repo is used')}</span><Button type="button" size="sm" onClick={() => void pick((c, p) => ({ ...c, worktreeFolder: p }))}>{t('Choose folder')}</Button></div>
          )}
          {mode === 'perRepo' && config.repos.map((r) => (
            <div key={r.id} className="row gap"><span className="grow"><b>{r.label}</b> <span className="mono">{r.worktreeDir ?? t('inside the repo')}</span></span><Button type="button" size="sm" onClick={() => void pick((c, p) => patchRepo(r.id, (x) => ({ ...x, worktreeDir: p }))(c))}>{t('Choose folder')}</Button></div>
          ))}
          {mode === 'perRepo' && config.repos.length === 0 && <span className="hint">{t('Add a repo first.')}</span>}
        </div>
      </SettingRow>
      <SettingRow setting="coding.submodules" label={t('Submodules in new worktrees')} desc={t('Skip them for repositories with heavy nested submodules.')}>
        <Select label={t('Submodules in new worktrees')} value={config.worktreeSubmodules ?? 'recursive'} options={SUBMODULES} onChange={(v) => void save((c) => ({ ...c, worktreeSubmodules: v as CodeConfig['worktreeSubmodules'] }))} />
      </SettingRow>
      <SettingRow setting="coding.fast-worktree" label={t('Faster new worktrees')} desc={t('Copies a cached checkout when the disk allows it.')}>
        <Switch checked={config.fastWorktree === true} label={t('Faster new worktrees')} onChange={(v) => void save((c) => ({ ...c, fastWorktree: v }))} />
      </SettingRow>
      <SettingRow setting="coding.clone-host-folders" label={t('Clone into host folders')} desc={t('Clones go into host/owner/repo folders, not one flat folder.')}>
        <Switch checked={config.cloneHostFolders === true} label={t('Clone into host folders')} onChange={(v) => void save((c) => ({ ...c, cloneHostFolders: v }))} />
      </SettingRow>
      <SettingRow setting="coding.fetch-interval" label={t('Fetch from origin')} desc={t('Keeps the behind count current. Fetching changes no files.')}>
        <Select label={t('Fetch from origin')} value={String(config.fetchSeconds ?? (config.fetchMinutes !== undefined ? config.fetchMinutes * 60 : 30))} options={FETCH} onChange={(v) => void save((c) => ({ ...c, fetchMinutes: undefined, fetchSeconds: Number(v) as CodeConfig['fetchSeconds'] }))} />
      </SettingRow>
      <SettingRow setting="coding.cleanup-repo" label={t('Cleanup per project')} desc={t('Each project\'s cleanup rule and sparse checkout folders.')} block>
        <div className="stack gap-3">
          {config.repos.filter((r) => r.vcs !== 'none').map((r) => <RepoWorktree key={r.id} repo={r} save={(f) => void save(patchRepo(r.id, f))} />)}
          {config.repos.length === 0 && <span className="hint">{t('Add a project first.')}</span>}
        </div>
      </SettingRow>
      {err && <Banner kind="error">{err}</Banner>}
    </>
  )
}

/** How long the Bots' own files stay (Settings > Backup & storage, with the other "keep for" rows). */
export function RetentionRow() {
  const { config, err, save } = useSavedConfig()
  if (!config) return null
  return (
    <>
      <SettingRow setting="coding.retention" label={t('Keep Bot captures and logs for')} desc={t('Days before browser captures and old logs are deleted. 0 keeps them.')}>
        <div className="row gap">
          <DaysInput label={t('Captures (days)')} value={config.captureRetentionDays} onCommit={(v) => void save((c) => ({ ...c, captureRetentionDays: v }))} />
          <DaysInput label={t('Logs (days)')} value={config.logRetentionDays} onCommit={(v) => void save((c) => ({ ...c, logRetentionDays: v }))} />
        </div>
      </SettingRow>
      {err && <Banner kind="error">{err}</Banner>}
    </>
  )
}

/** Who writes commit, pull request and review text. */
export function WriterRows() {
  const { config, err, save } = useSavedConfig()
  if (!config) return null
  return (
    <>
      <SettingRow setting="coding.writer-model" label={t('Commit and PR writer model')} desc={t('Writes commit messages, pull request text and branch names.')}>
        <ModelField label={t('Commit and PR writer model')} value={config.writerModel ?? ''} none="Background model (default)" onChange={(v) => void save(withText('writerModel', v))} />
      </SettingRow>
      <SettingRow setting="coding.review-guide" label={t('Review guide model and instructions')} desc={t('Used when you press Write guide in a session.')}>
        <div className="stack gap-2">
          <ModelField label={t('Review guide model')} value={config.reviewModel ?? ''} none="Background model (default)" onChange={(v) => void save(withText('reviewModel', v))} />
          <SavedText area className="textarea" rows={2} maxLength={500} aria-label={t('Review guide instructions')} placeholder={t('Extra instructions (optional), for example: focus on security')} value={config.reviewNotes ?? ''} onSave={(v) => void save(withText('reviewNotes', v))} />
        </div>
      </SettingRow>
      <SettingRow setting="coding.agent-credits" label={t('Remove agent credits when merging')} desc={t('A squash merge drops agent co-author lines. People stay credited.')}>
        <Switch checked={config.removeAgentCredits === true} label={t('Remove agent credits when merging')} onChange={(v) => void save((c) => ({ ...c, removeAgentCredits: v }))} />
      </SettingRow>
      {err && <Banner kind="error">{err}</Banner>}
    </>
  )
}

/** Off by default: coding sessions use only the project's own Claude Code setup. Stored as the plugin's `globalSetup` setting. */
export function GlobalSetup() {
  const [on, setOn] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { void api.settings().then((s) => setOn(s.plugins?.['claude-code']?.globalSetup === true)).catch(() => {}) }, [])
  const set = async (v: boolean) => {
    setErr(null)
    try { const s = await api.patchSettings(schemaPatch('claude-code', 'globalSetup', v)); setOn(s.plugins?.['claude-code']?.globalSetup === true) } catch (e) { setErr(errText(e)) }
  }
  return (
    <>
      <SettingRow setting="coding.global-setup" label={t('Use my Claude Code setup')} desc={t('Sessions also load your own settings, plugins, hooks and MCP servers.')}>
        <Switch checked={on} label={t('Use my Claude Code setup')} onChange={(v) => void set(v)} />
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
  return <input type="number" min={0} max={3650} aria-label={label} placeholder={label} value={v} style={{ width: 144, flex: 'none' }} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit() }} />
}

/** The cleanup rules: each is one row of a small form. */
export function RulesEditor({ rules, onChange }: { rules: CodeCleanupRules; onChange: (r: CodeCleanupRules) => void }) {
  const set = (p: Partial<CodeCleanupRules>) => onChange({ ...rules, ...p })
  return (
    <div className="stack gap-2">
      <div className="row gap"><span className="grow">{t('Delete after this many inactive days')}</span><DaysInput label={t('Inactive days')} value={rules.inactiveDays} onCommit={(v) => set({ inactiveDays: v })} /></div>
      <div className="row gap"><span className="grow">{t('Delete this many days after it is settled')}</span><DaysInput label={t('Days after settled')} value={rules.settledDays} onCommit={(v) => set({ settledDays: v })} /></div>
      {/* "Clean up finished worktrees" covers this; only someone who already set this rule sees it, to turn it off. */}
      {rules.onMerged === true && <div className="row gap"><span className="grow">{t('Delete when its pull request is merged')}</span><Switch checked label={t('When its pull request is merged')} onChange={(v) => set({ onMerged: v })} /></div>}
      <div className="row gap"><span className="grow">{t('Delete when it has no commits of its own')}</span><Switch checked={rules.noCommits === true} label={t('When it has no commits of its own')} onChange={(v) => set({ noCommits: v })} /></div>
      <div className="row gap"><span className="grow">{t('Keep worktrees that hold')}</span><Select label={t('Keep worktrees that hold')} value={rules.keep ?? 'uncommitted'} options={KEEP} onChange={(v) => set({ keep: v as CodeCleanupRules['keep'] })} /></div>
    </div>
  )
}

/** One project's cleanup override and sparse folders. */
function RepoWorktree({ repo, save }: { repo: CodeRepo; save: (f: (r: CodeRepo) => CodeRepo) => void }) {
  const scope = repo.cleanup === 'off' ? 'off' : repo.cleanup ? 'custom' : 'inherit'
  const commit = (text: string) => {
    const list = text.split(',').map((x) => x.trim()).filter(Boolean)
    if (list.join(',') !== (repo.sparsePaths ?? []).join(',')) save((r) => { const { sparsePaths: _s, ...rest } = r; return list.length ? { ...rest, sparsePaths: list } : rest })
  }
  return (
    <div className="stack gap-2" data-testid={`wt-repo-${repo.id}`}>
      <div className="row gap"><b className="grow">{repo.label}</b>
        <Select label={`${repo.label} cleanup`} value={scope} options={SCOPES} onChange={(v) => save((r) => { const { cleanup: _c, ...rest } = r; return v === 'off' ? { ...rest, cleanup: 'off' } : v === 'custom' ? { ...rest, cleanup: { enabled: true } } : rest })} />
      </div>
      {scope === 'custom' && typeof repo.cleanup === 'object' && (
        <>
          <Switch checked={repo.cleanup.enabled} label={t('Clean up this project\'s worktrees')} onChange={(v) => save((x) => ({ ...x, cleanup: { ...(typeof x.cleanup === 'object' ? x.cleanup : OFF), enabled: v } }))} />
          {repo.cleanup.enabled && <RulesEditor rules={repo.cleanup} onChange={(r) => save((x) => ({ ...x, cleanup: r }))} />}
        </>
      )}
      <SavedText className="mono" aria-label={`${repo.label} sparse checkout folders`} placeholder={t('Sparse checkout folders, e.g. packages/app, docs')} value={(repo.sparsePaths ?? []).join(', ')} onSave={commit} />
    </div>
  )
}

/** "Delete now": name what the rules would remove and ask, then run them, and read the last report (removed, kept and why, orphaned). */
function CleanNow() {
  const [rep, setRep] = useState<CodeCleanupReport | null>(null)
  const [busy, setBusy] = useState<'dry' | 'run' | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { void codeApi.cleanupReport().then(setRep).catch(() => {}) }, [])
  const run = async (dry: boolean) => { setBusy(dry ? 'dry' : 'run'); setErr(null); try { setRep(await codeApi.cleanupRun(dry)) } catch (e) { setErr(errText(e)) } finally { setBusy(null) } }
  const ask = async () => {
    setBusy('run'); setErr(null)
    try {
      const { removed } = await codeApi.cleanupRun(true)
      const body = <div className="stack gap-1">{removed.slice(0, 10).map((r) => <span key={r.id} className="mono pre-wrap">{r.path}</span>)}{removed.length > 10 && <span className="hint">{t('and {n} more', { n: removed.length - 10 })}</span>}</div>
      if (removed.length && !(await askConfirm({ title: removed.length === 1 ? t('Delete this worktree?') : t('Delete {n} worktrees?', { n: removed.length }), body, confirmLabel: t('Delete'), danger: true }))) return
      await run(false)
    } catch (e) { setErr(errText(e)) } finally { setBusy(null) }
  }
  return (
    <SettingRow setting="coding.cleanup-now" label={t('Clean up now')} desc={t('Runs the rules once. Preview removes nothing.')} block>
      <div className="stack gap-2">
        <div className="row gap">
          <Button type="button" size="sm" loading={busy === 'dry'} onClick={() => void run(true)}>{t('Preview')}</Button>
          <Button type="button" size="sm" loading={busy === 'run'} onClick={() => void ask()} data-testid="wt-clean-now">{t('Delete now')}</Button>
        </div>
        {err && <Banner kind="error">{err}</Banner>}
        {rep && (
          <div className="stack gap-1" data-testid="wt-report">
            <span className="hint">{t('{v0} {v1}: {length} {v3}, {length2} kept, {length3} not tracked, {length4} failed. {v7} {v8}{v9}.', { v0: rep.dryRun ? 'Preview' : 'Last run', v1: new Date(rep.at).toLocaleString(), length: rep.removed.length, v3: rep.dryRun ? 'would be removed' : 'removed', length2: rep.kept.length, length3: rep.orphaned.length, length4: rep.failed.length, v7: bytesText(rep.bytes), v8: rep.dryRun ? 'to recover' : 'recovered', v9: rep.files.captures + rep.files.logs ? `; ${rep.files.captures} captures and ${rep.files.logs} logs deleted` : '' })}</span>
            {rep.removed.map((r) => <span key={r.id} className="mono">{t('Removed {path}: {rule}', { path: r.path, rule: r.rule })}</span>)}
            {rep.kept.map((r) => <span key={r.id} className="mono">{t('Kept {path}: {why}', { path: r.path, why: r.why })}</span>)}
            {rep.orphaned.map((r) => <span key={r.path} className="mono">{t('No session owns {path}{v1}', { path: r.path, v1: r.branch ? ` (${r.branch})` : '' })}</span>)}
            {rep.failed.map((r) => <span key={r.path} className="mono">{t('Failed {path}: {why}', { path: r.path, why: r.why })}</span>)}
          </div>
        )}
      </div>
    </SettingRow>
  )
}

const CTX_OPTIONS = ['3', '10', '25', '100'].map((v) => ({ value: v, label: `${v} lines` }))
/** Right under "Wrap long code lines", whose text says it uses these two while it is off. */
const WRAP_TOGGLES = [
  { setting: 'coding.diff-wrap', key: 'diffWrap', get label() { return t('Wrap long lines in diffs') }, get desc() { return t('Off: a long line scrolls sideways.') } },
  { setting: 'coding.file-wrap', key: 'fileWrap', get label() { return t('Wrap lines in files') }, get desc() { return t('Off: a long line scrolls sideways.') } },
] as const
const DIFF_TOGGLES = [
  { setting: 'coding.diff-whitespace', key: 'diffIgnoreWs', get label() { return t('Hide whitespace changes in diffs') }, get desc() { return t('A line that was only re-indented is left out.') } },
  { setting: 'coding.diff-hide-tests', key: 'diffHideTests', get label() { return t('Hide test files in diffs') }, get desc() { return t('Test files fold into one line you can open.') } },
  { setting: 'coding.diff-colorblind', key: 'diffColorblind', get label() { return t('Colour-blind colours in diffs') }, get desc() { return t('Blue and orange instead of green and red.') } },
] as const
/** The view switches stored as the plugin's settings. A change also drops the choice a view's own toolbar remembered. */
function useViewSettings() {
  const [vals, setVals] = useState<Record<string, unknown>>({})
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { void api.settings().then((s) => setVals(s.plugins?.['claude-code'] ?? {})).catch(() => {}) }, [])
  const set = async (key: string, v: unknown) => {
    setErr(null)
    try { const s = await api.patchSettings(schemaPatch('claude-code', key, v)); setVals(s.plugins?.['claude-code'] ?? {}); viewSettingChanged(key, v) } catch (e) { setErr(errText(e)) }
  }
  return { vals, set, err }
}

/** What the Diff and file views start with: wrapping first, next to the switch that overrides it. */
export function DiffRows() {
  const { vals, set, err } = useViewSettings()
  const toggles = (list: readonly { setting: string; key: string; label: string; desc: string }[]) => list.map(({ setting, key, label, desc }) => (
    <SettingRow key={setting} setting={setting} label={label} desc={desc}>
      <Switch checked={vals[key] === undefined ? key === 'fileWrap' : vals[key] === true} label={label} onChange={(v) => void set(key, v)} />
    </SettingRow>
  ))
  return (
    <>
      {toggles(WRAP_TOGGLES)}
      <SettingRow setting="coding.diff-layout" label={t('Diff layout')} desc={t('Split shows old and new side by side when there is room.')}>
        <Select label={t('Diff layout')} value={vals.diffLayout === 'split' ? 'split' : 'stacked'} options={[{ value: 'stacked', label: t('Stacked') }, { value: 'split', label: t('Split') }]} onChange={(v) => void set('diffLayout', v)} />
      </SettingRow>
      <SettingRow setting="coding.diff-context" label={t('Lines around each change')} desc={t('Unchanged lines shown above and below a change.')}>
        <Select label={t('Lines around each change')} value={typeof vals.diffContext === 'string' ? vals.diffContext : '3'} options={CTX_OPTIONS} onChange={(v) => void set('diffContext', v)} />
      </SettingRow>
      {toggles(DIFF_TOGGLES)}
      {err && <Banner kind="error">{err}</Banner>}
    </>
  )
}

/** Whether a session opens its panels by itself. */
export function ProactivePanelsRow() {
  const { vals, set, err } = useViewSettings()
  return (
    <>
      <SettingRow setting="coding.proactive-panels" label={t('Open panels automatically')} desc={t('Opens Diff, pull request or subagent panels as they appear.')}>
        <Switch checked={vals.proactivePanels === true} label={t('Open panels automatically')} onChange={(v) => void set('proactivePanels', v)} />
      </SettingRow>
      {err && <Banner kind="error">{err}</Banner>}
    </>
  )
}
