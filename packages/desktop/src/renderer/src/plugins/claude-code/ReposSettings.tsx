import { CODE_FORGE_LABELS, DEFAULT_CODE_PERMISSIONS, isPlainFolder, PLAIN_NOTE, PROJECT_COLORS, PROJECT_ICONS, type CodeConfig, type CodeForge, type CodeLayoutView, type CodeScriptsView, type CodePermissions, type CodeRepo } from '@tabs/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errText } from '../../api'
import { notifyError, useApp } from '../../context'
import { SettingRow } from '../../pages/settingRow'
import { ActionsField } from './ActionsField'
import { codeApi } from './api'
import { PermissionDefaultField } from './PermissionDefaultField'
import { useSavedConfig } from './codeConfig'
import { addTool, MODES, TOOL_SUGGESTIONS } from './permissions'
import { askConfirm, Banner, Field, Spinner, Button, Select, Switch } from '../../ui'
import { deleteSession } from './sessions/deleteSession'
import { SavedText, withText } from './WorktreeSettings'
import { ForgeStatus, useForges } from './ForgeStatus'
import { EnvPicker } from './EnvPicker'
import { RepositoriesField } from './RepositoriesField'
import { useFolderPicker } from './FolderBrowser'
import { useCodeMachines } from './useCodeMachines'
import { repoMachine, serverMachineId } from '../../lib/codeMachines'
import { t } from '../../../../shared/i18n'

const base = (p: string) => p.replace(/\/+$/, '').split('/').pop() ?? ''
const newRepo = (): CodeRepo => ({ id: `repo-${Math.random().toString(36).slice(2, 8)}`, path: '', label: '', base: 'origin/main' })

/** The Session terminal choices (`interactive` false / true) and what each does. */
export const SESSION_TERMINALS = [
  { value: 'headless', get label() { return t('Structured') }, get hint() { return t('Tabs runs Claude Code and shows its output in the session tab.') } },
  { value: 'live', get label() { return t('Live CLI') }, get hint() { return t('A real terminal you can type into. Approvals still come to Tabs.') } },
] as const

export const DENY_RULES_MAX = 50
/** The Extra deny rules box: one Claude Code rule per line; blanks and repeats dropped, the first 50 kept. */
export const parseDenyRules = (text: string): string[] => [...new Set(text.split('\n').map((l) => l.trim()).filter(Boolean))].slice(0, DENY_RULES_MAX)

type Save = (edit: (c: CodeConfig) => CodeConfig) => Promise<boolean>
const REPO_KEPT = ['worktreeDir', 'cleanup', 'sparsePaths', 'defaults'] as const // saved by their own controls: a project card never undoes them
const finished = (a: { name: string; command: string }) => !!a.name.trim() && !!a.command.trim()
/** The stored list with one project's card written over it (added when new), keeping what other controls own. */
export function putRepo(c: CodeConfig, r: CodeRepo): CodeConfig {
  const now = c.repos.find((x) => x.id === r.id)
  const path = r.path.trim()
  const next = { ...r, label: r.label.trim() || base(path), path } as Record<string, unknown>
  if (r.actions) next.actions = r.actions.filter(finished) // a half-typed action stays on the card until it has both
  for (const k of REPO_KEPT) { delete next[k]; if (now?.[k] !== undefined) next[k] = now[k] }
  const repo = next as unknown as CodeRepo
  return { ...c, repos: now ? c.repos.map((x) => (x.id === r.id ? repo : x)) : [...c.repos, repo] }
}

/** Asked before a change that lets sessions do more on their own. */
const loosen = async (title: string, body: string, apply: () => unknown) => { if (await askConfirm({ title, body, confirmLabel: t('Turn on'), danger: true })) void apply() }

/** The projects coding sessions run in. Each change saves at once. */
export function ReposSettings() {
  const { config, err, save } = useSavedConfig()
  if (!config) return <Spinner label={t('Loading…')} />
  return <ProjectList config={config} save={save} error={err} />
}

/** The list apart from the stored config, so a test can render it without the network. */
export function ProjectList({ config, save, error }: { config: CodeConfig; save: Save; error?: string | null }) {
  const [added, setAdded] = useState<CodeRepo[]>([]) // not stored until it has a folder
  const forges = useForges()
  const logins = forges.data?.forges.find((f) => f.kind === 'github')?.accounts ?? []
  const repos = [...config.repos, ...added.filter((a) => !config.repos.some((r) => r.id === a.id))]
  return (
    <div className="stack gap-3">
      {repos.length === 0 && <p className="hint">{t('Add a folder to start sessions in it.')}</p>}
      {repos.map((r) => (
        <RepoCard key={r.id} r={r} logins={logins}
          commit={(next) => (next.path.trim() ? save((c) => putRepo(c, next)) : Promise.resolve(false))}
          remove={() => { setAdded((a) => a.filter((x) => x.id !== r.id)); if (config.repos.some((x) => x.id === r.id)) void save((c) => ({ ...c, repos: c.repos.filter((x) => x.id !== r.id) })) }} />
      ))}
      {error && <Banner kind="error">{error}</Banner>}
      <div><Button type="button" onClick={() => setAdded((a) => [...a, newRepo()])} size="sm">{t('Add repo')}</Button></div>
    </div>
  )
}

/** Approvals for coding sessions: one group. */
export function PermissionRows() {
  const { config, err, save } = useSavedConfig()
  if (!config) return <Spinner label={t('Loading…')} />
  return <PermissionList config={config} save={save} error={err} />
}

const MODE_REACH: Record<CodePermissions['mode'], number> = { ask: 0, allowed: 1, auto: 2 }

export function PermissionList({ config, save, error }: { config: CodeConfig; save: Save; error?: string | null }) {
  const p = config.permissions ?? DEFAULT_CODE_PERMISSIONS
  const [entry, setEntry] = useState('')
  const set = (x: Partial<CodePermissions>) => save((c) => ({ ...c, permissions: { ...(c.permissions ?? DEFAULT_CODE_PERMISSIONS), ...x } }))
  const add = () => { void set({ allowedTools: addTool(p.allowedTools, entry) }); setEntry('') }
  const setMode = (mode: CodePermissions['mode']) => (MODE_REACH[mode] > MODE_REACH[p.mode] ? void loosen(t('Let sessions do more without asking?'), t(MODES.find((m) => m.value === mode)!.hint), () => set({ mode })) : void set({ mode }))
  return (
    <>
      <PermissionDefaultField initial={config.defaultMode} />
      <SettingRow setting="coding.permission-act" label={t('When a session wants to act')} desc={`${t(MODES.find((m) => m.value === p.mode)!.hint)}. ${t('Force-push and hard reset always ask.')}`}>
        {(id) => <select id={id} value={p.mode} onChange={(e) => setMode(e.target.value as CodePermissions['mode'])}>{MODES.map((m) => <option key={m.value} value={m.value}>{t(m.label)}</option>)}</select>}
      </SettingRow>
      {p.mode === 'allowed' && (
        <SettingRow setting="coding.allowed-tools" label={t('Allowed tools')} desc={t('Run without asking.')} block>
          {(id) => (
            <div className="stack gap-2">
              <div className="row gap wrap">
                {p.allowedTools.map((x) => <span key={x} className="badge mono">{x} <Button type="button" aria-label={`Remove ${x}`} onClick={() => void set({ allowedTools: p.allowedTools.filter((y) => y !== x) })} size="sm">×</Button></span>)}
                {p.allowedTools.length === 0 && <span className="hint">{t('None yet: everything but reading asks.')}</span>}
              </div>
              <div className="row gap">
                <input id={id} className="grow mono" list="code-tool-suggestions" value={entry} placeholder={t('Pick or type a tool or command, like git or Edit')} onChange={(e) => setEntry(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
                <datalist id="code-tool-suggestions">{TOOL_SUGGESTIONS.filter((x) => !p.allowedTools.includes(x)).map((x) => <option key={x} value={x} />)}</datalist>
                <Button type="button" disabled={!entry.trim()} onClick={add} size="sm">{t('Add')}</Button>
              </div>
            </div>
          )}
        </SettingRow>
      )}
      <SettingRow setting="coding.deny-rules" label={t('Extra deny rules')} desc={t('One Claude Code rule per line, up to {DENY_RULES_MAX}. Always refused.', { DENY_RULES_MAX })} block>
        {(id) => <SavedText area id={id} className="mono" rows={3} spellCheck={false} placeholder={t('Bash(rm -rf *)\nRead(./secrets/**)')} value={(config.denyRules ?? []).join('\n')} onSave={(text) => void save((c) => ({ ...c, denyRules: parseDenyRules(text) }))} />}
      </SettingRow>
      <SettingRow setting="coding.terminal-approvals" label={t('Terminal approvals')} desc={p.agentDecides ? t('Live terminal sessions. You are asked only for real decisions; the rest is logged.') : t('Live terminal sessions. You are asked for every approval.')}>
        {(id) => <select id={id} value={p.agentDecides ? 'agent' : 'ask'} onChange={(e) => (e.target.value === 'agent' ? void loosen(t('Let the agent decide?'), t('Terminal sessions stop asking you for routine approvals.'), () => set({ agentDecides: true })) : void set({ agentDecides: false }))}><option value="agent">{t('Agent decides')}</option><option value="ask">{t('Ask me')}</option></select>}
      </SettingRow>
      <SettingRow setting="coding.allow-bypass" label={t('Allow bypass-permissions coding sessions')} desc={t('Lets a Bot ask for a session that runs without approval cards.')}>
        <Switch label={t('Allow bypass-permissions coding sessions')} checked={config.allowBypass === true} onChange={(on) => (on
          ? void loosen(t('Allow bypass-permissions sessions?'), t('A Bot may ask for a session that runs commands and edits without approval cards. The deny list still applies. A turn that read outside content can never ask.'), () => save((c) => ({ ...c, allowBypass: true })))
          : void save((c) => ({ ...c, allowBypass: false })))} />
      </SettingRow>
      {error && <Banner kind="error">{error}</Banner>}
    </>
  )
}

/** How Claude Code and Codex are run: rarely changed. */
export function EngineSetupRows() {
  const { config, err, save } = useSavedConfig()
  if (!config) return <Spinner label={t('Loading…')} />
  return <EngineSetupList config={config} save={save} error={err} />
}

export function EngineSetupList({ config, save, error }: { config: CodeConfig; save: Save; error?: string | null }) {
  return (
    <>
      <SettingRow setting="coding.codex-tools" label={t('Codex tools')} desc={config.codexGlobalSetup ? t('Your own Codex plugins are not covered by approval cards.') : t('No plugins, apps or MCP servers: approval cards do not cover them.')}>
        {(id) => <select id={id} value={config.codexGlobalSetup ? 'global' : 'own'} onChange={(e) => (e.target.value === 'global'
          ? void loosen(t('Use your own Codex setup?'), t('Your Codex plugins, apps and MCP servers can control apps on your Mac and are not covered by approval cards.'), () => save((c) => ({ ...c, codexGlobalSetup: true })))
          : void save((c) => ({ ...c, codexGlobalSetup: false })))}><option value="own">{t('Tabs only')}</option><option value="global">{t('Use my global Codex setup')}</option></select>}
      </SettingRow>
      <SettingRow setting="coding.cli-path" label={t('Claude CLI path')} desc={t('Set only if Tabs cannot find Claude Code.')}>
        {(id) => <SavedText id={id} className="mono" value={config.cliPath ?? ''} placeholder={t('Auto-detect')} onSave={(v) => void save(withText('cliPath', v))} />}
      </SettingRow>
      {error && <Banner kind="error">{error}</Banner>}
    </>
  )
}

/** How a session you start here runs, and which Bot hosts it. */
export function SessionHostRows() {
  const { config, err, save } = useSavedConfig()
  if (!config) return null
  return <SessionHostList config={config} save={save} error={err} />
}

export function SessionHostList({ config, save, error }: { config: CodeConfig; save: Save; error?: string | null }) {
  const { agents } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot')
  const terminal = SESSION_TERMINALS.find((x) => x.value === (config.interactive ? 'live' : 'headless'))!
  return (
    <>
      {/* `save` runs its callback after a round trip, when React has already put the select back: read the pick first. */}
      <SettingRow setting="coding.session-terminal" label={t('Session terminal')} desc={terminal.hint}>
        {(id) => <select id={id} value={terminal.value} onChange={(e) => { const interactive = e.target.value === 'live'; void save((c) => ({ ...c, interactive })) }}>{SESSION_TERMINALS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</select>}
      </SettingRow>
      <SettingRow setting="coding.default-bot" label={t('Default Bot for sessions')} desc={t('Hosts the sessions you start here.')}>
        {(id) => <select id={id} value={config.defaultAgentId ?? ''} onChange={(e) => { const defaultAgentId = e.target.value || undefined; void save((c) => ({ ...c, defaultAgentId })) }}><option value="">{t('Main')}</option>{bots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
      </SettingRow>
      {error && <Banner kind="error">{error}</Banner>}
    </>
  )
}

/** The project file's automatic commands. They run by themselves only while exactly these commands are approved; a changed one waits here (sec-7-07). */
function ScriptsField({ r }: { r: CodeRepo }) {
  const [v, setV] = useState<CodeScriptsView | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { codeApi.scripts(r.id).then(setV).catch(() => setV(null)) }, [r.id, r.projectScripts])
  if (!v || !v.automatic.length) return null
  const todo = v.automatic.some((a) => !a.approved)
  return <Field label={t('Automatic commands')}>
    {() => <div className="stack gap-2">
      {v.automatic.map((a) => <div key={a.name} className="stack gap-1"><code>{a.name}: {a.command}</code><span className="hint">{a.approved ? t('Approved') : t('Not approved: it will not run by itself')}</span></div>)}
      <span className="hint">{t('From .tabs/project.json or t3.json. Only the exact commands you approved run by themselves; a changed command waits for you here. Running one by hand is unaffected.')}</span>
      {todo && <div className="row gap-2"><Button onClick={() => { setErr(''); codeApi.approveScripts(r.id).then(setV).catch((e) => setErr(errText(e))) }}>{t('Approve changed commands')}</Button></div>}
      {err && <Banner kind="error">{err}</Banner>}
    </div>}
  </Field>
}

/** The project file's worktreeLayout commands, shown whole so the owner approves exactly what will run (a changed command asks again). */
function LayoutField({ r }: { r: CodeRepo }) {
  const [v, setV] = useState<CodeLayoutView | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { codeApi.layout(r.id).then(setV).catch(() => setV(null)) }, [r.id])
  if (!v || (!v.create && !v.remove)) return null
  const act = (p: Promise<CodeLayoutView>) => { setErr(''); p.then(setV).catch((e) => setErr(errText(e))) }
  const row = (w: 'create' | 'remove') => v[w] && <div key={w} className="stack gap-1"><code>{w}: {v[w]!.command}</code><span className="hint">{v[w]!.approved ? t('Approved') : t('Not approved: it will not run')}</span></div>
  const todo = (['create', 'remove'] as const).filter((w) => v[w] && !v[w]!.approved)
  return <Field label={t('Worktree layout commands')}>
    {() => <div className="stack gap-2">
      {row('create')}{row('remove')}
      <span className="hint">{t('From .tabs/project.json. With an approved create command, a new task builds its workspace with it (10 minute limit, one at a time) instead of a plain worktree; remove runs before the workspace is cleaned up. Only you can approve, and a changed command asks again.')}</span>
      <div className="row gap-2">
        {todo.length > 0 && <Button onClick={() => act(codeApi.approveLayout(r.id, Object.fromEntries(todo.map((w) => [w, v[w]!.command]))))}>{t('Approve exactly these commands')}</Button>}
        {(v.create?.approved || v.remove?.approved) && <Button onClick={() => act(codeApi.revokeLayout(r.id))}>{t('Withdraw approval')}</Button>}
      </div>
      {err && <Banner kind="error">{err}</Banner>}
    </div>}
  </Field>
}

const typing = (e: Element | null) => e instanceof HTMLTextAreaElement || (e instanceof HTMLInputElement && e.type === 'text')

/** One project. A choice saves at once; typed text saves when its box loses focus. */
function RepoCard({ r: stored, logins, commit, remove }: { r: CodeRepo; logins: string[]; commit(r: CodeRepo): Promise<boolean>; remove(): void }) {
  const [r, setR] = useState(stored)
  const sent = useRef(JSON.stringify(stored))
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => { if (JSON.stringify(r) === sent.current && (r.actions ?? []).every(finished)) { sent.current = JSON.stringify(stored); setR(stored) } }, [stored]) // eslint-disable-line react-hooks/exhaustive-deps -- a server change never overwrites an unsaved edit
  const patch = (p: Partial<CodeRepo>) => setR((x) => ({ ...x, ...p }))
  const flush = useCallback(() => {
    const next = JSON.stringify(r)
    if (next === sent.current || !r.path.trim()) return
    const was = sent.current
    sent.current = next
    void commit(r).then((ok) => { if (!ok) sent.current = was })
  }, [r, commit])
  useEffect(() => { const a = document.activeElement; if (!(card.current?.contains(a) && typing(a))) flush() }, [r]) // eslint-disable-line react-hooks/exhaustive-deps
  const [branches, setBranches] = useState<string[] | null>(null)
  const plain = isPlainFolder(r) // no base branch, git host, hooks or worktree edits to configure
  useEffect(() => {
    setBranches(null)
    if (plain) return
    codeApi.branches(r.id).then(setBranches).catch(() => setBranches([])) // an unsaved repo has none yet; the current base stays listed
  }, [r.id, stored.path, plain])
  const { machines } = useCodeMachines()
  const mid = repoMachine(r, machines)
  const folder = useFolderPicker(machines.find((m) => m.id === mid))
  const pick = async () => {
    const p = await folder.pick()
    if (p) patch({ path: p, machineId: mid === serverMachineId(machines) ? undefined : mid, ...(r.label ? {} : { label: base(p) }) })
  }
  const removeAll = async () => {
    try {
      const mine = (await codeApi.sessions()).filter((x) => x.repoId === r.id)
      if (mine.some((x) => x.live)) throw new Error('Stop its running sessions first')
      if (!(await askConfirm({ title: `Remove "${r.label || base(r.path)}" and its ${mine.length} session${mine.length === 1 ? '' : 's'}?`, body: 'The sessions and their transcripts are deleted everywhere. The folder and its files are not touched. This cannot be undone.', confirmLabel: t('Remove'), danger: true }))) return
      for (const x of mine) await deleteSession(x.id)
      remove()
    } catch (e) { notifyError(e) }
  }
  const removeKeeping = async () => {
    if (!r.path.trim() || (await askConfirm({ title: `Remove "${r.label || base(r.path)}"?`, body: t('Its sessions stay. The folder and its files are not touched.'), confirmLabel: t('Remove'), danger: true }))) remove()
  }
  return (
    <div className="card code-repo" ref={card} onBlur={flush} onKeyDown={(e) => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) flush() }}>
      {folder.dialog}
      <div className="code-grid">
        <Field label={t('Computer')}>{() => <EnvPicker machines={machines} value={mid} readOnly={!!r.path} onChange={(id) => patch({ machineId: id === serverMachineId(machines) ? undefined : id })} />}</Field>
        <Field label={t('Folder')}>
          {(id) => (
            <div className="row gap">
              <input id={id} className="grow mono" value={r.path} placeholder={t('/path/to/project')} onChange={(e) => patch({ path: e.target.value })} />
              <Button type="button" onClick={() => void pick()} size="sm">{t('Pick folder')}</Button>
            </div>
          )}
        </Field>
        <Field label={t('Name')}>{(id) => <input id={id} value={r.label} placeholder={base(r.path) || t('Project')} onChange={(e) => patch({ label: e.target.value })} />}</Field>
        {plain ? <p className="hint" data-testid="repo-plain">{PLAIN_NOTE}</p> : <Field label={t('Base branch')}>{(id) => <select id={id} className="mono" value={r.base} disabled={!branches} onChange={(e) => patch({ base: e.target.value })}>{[...new Set([r.base, ...(branches ?? [])])].map((b) => <option key={b} value={b}>{b}</option>)}</select>}</Field>}
      </div>
      {!plain && r.projectScripts && <ScriptsField r={stored} />}
      {!plain && <LayoutField r={stored} />}
      <details>
      <summary>{t('Project options')}</summary>
      <div className="stack gap-3">
      {!plain && <Field label={t('Git host')}>
        {(id) => <><select id={id} value={r.forge ?? ''} onChange={(e) => patch({ forge: (e.target.value || undefined) as CodeForge | undefined })}><option value="">{t('Detect from the remote (default)')}</option>{(Object.keys(CODE_FORGE_LABELS) as CodeForge[]).map((k) => <option key={k} value={k}>{CODE_FORGE_LABELS[k]}</option>)}</select><span className="hint">{t('Only for a self-hosted server Tabs cannot recognise.')}</span></>}
      </Field>}
      {!plain && logins.length > 0 && <Field label={t('GitHub account')}>
        {(id) => <><Select id={id} label={t('GitHub account')} value={r.ghUser ?? ''} options={[{ value: '', label: t('The owner\'s account from Source control, else the active gh login') }, ...logins.map((l) => ({ value: l, label: l }))]} onChange={(v) => patch({ ghUser: v || undefined })} /><span className="hint">{t('Pull requests and sessions here run as this login.')}</span></>}
      </Field>}
      {!plain && <Field label={t('File edits')}>
        {(id) => <><select id={id} value={r.permissionMode ?? 'ask'} onChange={(e) => (e.target.value === 'edits' ? void loosen(t('Auto-approve file edits?'), t('Sessions in this project change files in their worktree without asking.'), () => patch({ permissionMode: 'edits' })) : patch({ permissionMode: 'ask' }))}><option value="ask">{t('Ask for each edit (default)')}</option><option value="edits">{t('Auto-approve in the task worktree (off by default)')}</option></select><span className="hint">{t('Shell commands, pushes, web and sensitive files still ask.')}</span></>}
      </Field>}
      {!plain && <Field label={t('Git hooks on Commit and Push buttons')}>
        {(id) => <><select id={id} value={r.gitHooks ? 'on' : 'off'} onChange={(e) => (e.target.value === 'on' ? void loosen(t('Run this repo\'s git hooks?'), t('Commit and Push then run its hooks as you.'), () => patch({ gitHooks: true })) : patch({ gitHooks: false }))}><option value="off">{t('Skip hooks (default)')}</option><option value="on">{t('Run the repo\'s git hooks')}</option></select><span className="hint">{t('A hook runs as you, so leave this off unless you rely on one.')}</span></>}
      </Field>}
      {!plain && <Field label={t('Project file scripts')}>
        {(id) => <><select id={id} value={r.projectScripts ? 'on' : 'off'} onChange={(e) => (e.target.value === 'on' ? void loosen(t('Run project actions by themselves?'), t('Setup and settle actions from this project\'s file run without a click.'), () => patch({ projectScripts: true })) : patch({ projectScripts: false }))}><option value="off">{t('Run only when I click (default)')}</option><option value="on">{t('Also run setup and settle actions by themselves')}</option></select><span className="hint">{t('From .tabs/project.json. Bot and untrusted sessions never run them.')}</span></>}
      </Field>}
      {!r.machineId && <ActionsField r={r} patch={patch} />}
      <RepositoriesField r={r} />
      <Field label={t('Trust this project')}>
        {(id) => <><select id={id} value={r.trusted ? 'on' : 'off'} onChange={(e) => (e.target.value === 'on' ? void loosen(t('Trust this project?'), t('New sessions you start here run on their own and ask when a step is risky.'), () => patch({ trusted: true })) : patch({ trusted: false }))}><option value="off">{t('Not trusted (default)')}</option><option value="on">{t('Trusted: new sessions start in Auto')}</option></select><span className="hint">{t('New sessions start in Auto unless a default permission is set.')}</span></>}
      </Field>
      <Field label={t('Colour')}>
        {(id) => <select id={id} value={r.color ?? ''} onChange={(e) => patch({ color: (e.target.value || undefined) as CodeRepo['color'] })}><option value="">{t('Automatic')}</option>{PROJECT_COLORS.map((c) => <option key={c} value={c}>{c[0]!.toUpperCase() + c.slice(1)}</option>)}</select>}
      </Field>
      <Field label={t('Icon')}>
        {(id) => (
          <div className="row gap">
            <select id={id} value={!r.icon ? '' : (PROJECT_ICONS as readonly string[]).includes(r.icon) ? r.icon : '__emoji'} onChange={(e) => patch({ icon: e.target.value === '__emoji' ? '🙂' : e.target.value || undefined })}><option value="">{t('Automatic (favicon, else a monogram)')}</option>{PROJECT_ICONS.map((n) => <option key={n} value={n}>{n[0]!.toUpperCase() + n.slice(1)}</option>)}<option value="__emoji">{t('Emoji')}</option></select>
            {r.icon && !(PROJECT_ICONS as readonly string[]).includes(r.icon) && <input aria-label={t('Emoji')} className="mono" size={4} maxLength={8} value={r.icon} onChange={(e) => patch({ icon: e.target.value.trim() || undefined })} />}
          </div>
        )}
      </Field>
      {!r.machineId && <Field label={t('Image file')}>
        {(id) => <><input id={id} className="mono" value={r.iconImage ?? ''} placeholder={t('assets/logo.png (inside the folder; empty uses its favicon)')} onChange={(e) => patch({ iconImage: e.target.value.trim() || undefined })} /><span className="hint">{t('A small image inside the project folder. It replaces the icon.')}</span></>}
      </Field>}
      <Field label={t('Pinned')}>
        {(id) => <select id={id} value={r.pinned ? 'on' : 'off'} onChange={(e) => patch({ pinned: e.target.value === 'on' || undefined })}><option value="off">{t('No')}</option><option value="on">{t('Yes: first in project pickers')}</option></select>}
      </Field>
      <Field label={t('Archived')}>
        {(id) => <><select id={id} value={r.archived ? 'on' : 'off'} onChange={(e) => patch({ archived: e.target.value === 'on' || undefined })}><option value="off">{t('No')}</option><option value="on">{t('Yes: hidden from project pickers')}</option></select><span className="hint">{t('Its sessions stay in the list.')}</span></>}
      </Field>
      <Field label={t('Group checkouts')}>
        {(id) => <select id={id} value={r.grouping ?? ''} onChange={(e) => patch({ grouping: (e.target.value || undefined) as CodeRepo['grouping'] })}><option value="">{t('Follow the Sessions list setting')}</option><option value="repository">{t('By repository')}</option><option value="path">{t('By repository path')}</option><option value="separate">{t('Keep separate')}</option></select>}
      </Field>
      </div>
      </details>
      <div className="row gap"><span className="spacer" /><Button type="button" onClick={() => void removeAll()} variant="danger" size="sm" tip="Delete this project and all its sessions. The folder's files stay.">{t('Remove with its sessions')}</Button><Button type="button" onClick={() => void removeKeeping()} variant="danger" size="sm" tip="Remove the project; its sessions stay">{t('Remove')}</Button></div>
    </div>
  )
}
