import { CODE_FORGE_LABELS, DEFAULT_CODE_PERMISSIONS, isPlainFolder, PLAIN_NOTE, PROJECT_COLORS, PROJECT_ICONS, type CodeConfig, type CodeForge, type CodeLayoutView, type CodePermissions, type CodeRepo } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText } from '../../api'
import { notifyError, useApp } from '../../context'
import { codeApi } from './api'
import { addTool, MODES, TOOL_SUGGESTIONS } from './permissions'
import { askConfirm, Banner, Field, Spinner, Button, Select } from '../../ui'
import { deleteSession } from './sessions/deleteSession'
import { useCodeConfig } from '../coding/hooks'
import { keepWorktree } from './WorktreeSettings'
import { ForgeStatus, useForges } from './ForgeStatus'
import { EnvPicker } from './EnvPicker'
import { RepositoriesField } from './RepositoriesField'
import { useFolderPicker } from './FolderBrowser'
import { useCodeMachines } from './useCodeMachines'
import { repoMachine, serverMachineId } from '../../lib/codeMachines'

const AUTH: { value: CodeConfig['auth']; label: string }[] = [
  { value: 'cli', label: 'Your Claude login (subscription)' },
]
const base = (p: string) => p.replace(/\/+$/, '').split('/').pop() ?? ''
const newRepo = (): CodeRepo => ({ id: `repo-${Math.random().toString(36).slice(2, 8)}`, path: '', label: '', base: 'origin/main' })

/** The Session terminal choices (`interactive` false / true) and what each does. */
export const SESSION_TERMINALS = [
  { value: 'headless', label: 'Structured', hint: 'Tabs drives Claude Code directly and shows its output in the session tab.' },
  { value: 'live', label: 'Live CLI', hint: 'the real claude TUI in a terminal you can watch and type into. Claude Code approvals still come to your Tabs cards, and each finished turn reports.' },
] as const

export const DENY_RULES_MAX = 50
/** The Extra deny rules box: one Claude Code rule per line; blanks and repeats dropped, the first 50 kept. */
export const parseDenyRules = (text: string): string[] => [...new Set(text.split('\n').map((l) => l.trim()).filter(Boolean))].slice(0, DENY_RULES_MAX)

/** Repos, permissions and session settings; one Save sends the whole config. */
export function ReposSettings() {
  const { config, reload } = useCodeConfig()
  if (!config) return <Spinner label="Loading…" />
  return <ReposSettingsForm config={config} reload={reload} />
}

/** The form, drafted from the config as first loaded (so a test can render it without the network). */
export function ReposSettingsForm({ config, reload }: { config: CodeConfig; reload(): Promise<void> }) {
  const { agents } = useApp()
  const [draft, setDraft] = useState<CodeConfig>(config)
  const [denyText, setDenyText] = useState(() => (config.denyRules ?? []).join('\n')) // the box keeps what was typed; the draft gets the parsed rules
  const [saved, setSaved] = useState(0) // bumps after a save so worktree lists reload
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [ok, setOk] = useState(false)
  const bots = agents.filter((a) => a.kind === 'bot')
  const forges = useForges()
  const logins = forges.data?.forges.find((f) => f.kind === 'github')?.accounts ?? []
  const patch = (id: string, p: Partial<CodeRepo>) => { setOk(false); setDraft({ ...draft, repos: draft.repos.map((r) => (r.id === id ? { ...r, ...p } : r)) }) }
  const save = async () => {
    setBusy(true); setErr(null); setOk(false)
    try {
      const out = await codeApi.putConfig(keepWorktree({ ...draft, repos: draft.repos.map((r) => ({ ...r, label: r.label.trim() || base(r.path), path: r.path.trim() })) }, await codeApi.config()))
      setDraft(out); setDenyText((out.denyRules ?? []).join('\n')); setSaved((n) => n + 1); setOk(true); void reload()
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <div className="stack gap-4">
      <section className="stack gap-3">
        <h3 className="code-group">Repos</h3>
        {draft.repos.length === 0 && <p className="hint">No folders yet. Add any folder to start sessions in it; a git repo also gets branches and pull requests.</p>}
        {draft.repos.map((r) => <RepoCard key={r.id} r={r} saved={saved} logins={logins} patch={(p) => patch(r.id, p)} remove={() => { setOk(false); setDraft({ ...draft, repos: draft.repos.filter((x) => x.id !== r.id) }) }} />)}
        <div><Button type="button" onClick={() => { setOk(false); setDraft({ ...draft, repos: [...draft.repos, newRepo()] }) }} size="sm">Add repo</Button></div>
      </section>
      <ForgeStatus info={forges.data} err={forges.err} reload={forges.reload} config={draft} onChange={(p) => { setOk(false); setDraft({ ...draft, ...p }) }} />
      <section className="stack gap-3">
        <h3 className="code-group">Session</h3>
        <Field label="Sign in with">
          {(id) => <><select id={id} value={draft.auth} onChange={(e) => setDraft({ ...draft, auth: e.target.value as CodeConfig['auth'] })}>{AUTH.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</select><span className="hint">Sessions use the Claude account you are logged in to in the Claude CLI. No key is passed.</span></>}
        </Field>
        <Field label="Session terminal">
          {(id) => <><select id={id} aria-label="Session terminal" value={draft.interactive ? 'live' : 'headless'} onChange={(e) => { setOk(false); setDraft({ ...draft, interactive: e.target.value === 'live' }) }}>{SESSION_TERMINALS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select>{SESSION_TERMINALS.map((t) => <span key={t.value} className="hint">{`${t.label}: ${t.hint}`}</span>)}</>}
        </Field>
        <Field label="Codex tools">
          {(id) => <><select id={id} aria-label="Codex tools" value={draft.codexGlobalSetup ? 'global' : 'own'} onChange={(e) => { setOk(false); setDraft({ ...draft, codexGlobalSetup: e.target.value === 'global' }) }}><option value="own">Tabs only (no plugins, apps or MCP servers)</option><option value="global">Use my global Codex setup</option></select><span className="hint">Your own Codex plugins, apps and MCP servers can control apps on your Mac and are not covered by approval cards. Off by default; takes effect for new sessions.</span></>}
        </Field>
        <Field label="Allow bypass-permissions coding sessions">
          {(id) => <><select id={id} aria-label="Allow bypass-permissions coding sessions" data-testid="cc-allow-bypass" value={draft.allowBypass ? 'on' : 'off'} onChange={(e) => { setOk(false); setDraft({ ...draft, allowBypass: e.target.value === 'on' }) }}><option value="off">Off: every session asks on approval cards (default)</option><option value="on">On: a session may run in bypass-permissions mode when asked</option></select><span className="hint">Bypass-permissions is Claude Code's --dangerously-skip-permissions: that session runs commands and edits without approval cards (Tabs's deny list still applies). Only you can turn this on; a Bot can ask for the mode only while it is on, and never from a turn that read web, email or other outside content. Sessions in this mode show a red Bypass badge.</span></>}
        </Field>
        <Field label="Claude CLI path">
          {(id) => <><input id={id} type="text" value={draft.cliPath ?? ''} placeholder="Auto-detect" onChange={(e) => { setOk(false); setDraft({ ...draft, cliPath: e.target.value.trim() || undefined }) }} /><span className="hint">Found automatically on your PATH, in ~/.local/bin, or in Homebrew. Set this only if detection fails.</span></>}
        </Field>
        <Field label="Default Bot for sessions started here">
          {(id) => <select id={id} value={draft.defaultAgentId ?? ''} onChange={(e) => setDraft({ ...draft, defaultAgentId: e.target.value || undefined })}><option value="">Main</option>{bots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
        </Field>
      </section>
      <PermissionsSection value={draft.permissions ?? DEFAULT_CODE_PERMISSIONS} onChange={(permissions) => { setOk(false); setDraft({ ...draft, permissions }) }} deny={denyText} onDeny={(t) => { setOk(false); setDenyText(t); setDraft({ ...draft, denyRules: parseDenyRules(t) }) }} />
      {err && <Banner kind="error">{err}</Banner>}
      <div className="row gap">
        <Button type="button" disabled={busy} loading={busy} onClick={() => void save()} variant="primary">Save</Button>
        {ok && <span className="hint" role="status">Saved</span>}
      </div>
    </div>
  )
}

/** The project file's worktreeLayout commands, shown whole so the owner approves exactly what will run (a changed command asks again). */
function LayoutField({ r }: { r: CodeRepo }) {
  const [v, setV] = useState<CodeLayoutView | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { codeApi.layout(r.id).then(setV).catch(() => setV(null)) }, [r.id])
  if (!v || (!v.create && !v.remove)) return null
  const act = (p: Promise<CodeLayoutView>) => { setErr(''); p.then(setV).catch((e) => setErr(errText(e))) }
  const row = (w: 'create' | 'remove') => v[w] && <div key={w} className="stack gap-1"><code>{w}: {v[w]!.command}</code><span className="hint">{v[w]!.approved ? 'Approved' : 'Not approved: it will not run'}</span></div>
  const todo = (['create', 'remove'] as const).filter((w) => v[w] && !v[w]!.approved)
  return <Field label="Worktree layout commands">
    {() => <div className="stack gap-2">
      {row('create')}{row('remove')}
      <span className="hint">From .tabs/project.json. With an approved create command, a new task builds its workspace with it (10 minute limit, one at a time) instead of a plain worktree; remove runs before the workspace is cleaned up. Only you can approve, and a changed command asks again.</span>
      <div className="row gap-2">
        {todo.length > 0 && <Button onClick={() => act(codeApi.approveLayout(r.id, Object.fromEntries(todo.map((w) => [w, v[w]!.command]))))}>Approve exactly these commands</Button>}
        {(v.create?.approved || v.remove?.approved) && <Button onClick={() => act(codeApi.revokeLayout(r.id))}>Withdraw approval</Button>}
      </div>
      {err && <Banner kind="error">{err}</Banner>}
    </div>}
  </Field>
}

function RepoCard({ r, saved, logins, patch, remove }: { r: CodeRepo; saved: number; logins: string[]; patch(p: Partial<CodeRepo>): void; remove(): void }) {
  const [branches, setBranches] = useState<string[] | null>(null)
  const plain = isPlainFolder(r) // no base branch, git host, hooks or worktree edits to configure
  useEffect(() => {
    setBranches(null)
    if (plain) return
    codeApi.branches(r.id).then(setBranches).catch(() => setBranches([])) // an unsaved repo has none yet; the current base stays listed
  }, [r.id, saved, plain])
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
      if (!(await askConfirm({ title: `Remove "${r.label || base(r.path)}" and its ${mine.length} session${mine.length === 1 ? '' : 's'}?`, body: 'The sessions and their transcripts are deleted everywhere. The folder and its files are not touched. This cannot be undone.', confirmLabel: 'Remove', danger: true }))) return
      for (const x of mine) await deleteSession(x.id)
      remove()
    } catch (e) { notifyError(e) }
  }
  return (
    <div className="card code-repo">
      {folder.dialog}
      <div className="code-grid">
        <Field label="Computer">{() => <EnvPicker machines={machines} value={mid} readOnly={!!r.path} onChange={(id) => patch({ machineId: id === serverMachineId(machines) ? undefined : id })} />}</Field>
        <Field label="Folder">
          {(id) => (
            <div className="row gap">
              <input id={id} className="grow mono" value={r.path} placeholder="/path/to/project" onChange={(e) => patch({ path: e.target.value })} />
              <Button type="button" onClick={() => void pick()} size="sm">Pick folder</Button>
            </div>
          )}
        </Field>
        <Field label="Name">{(id) => <input id={id} value={r.label} placeholder={base(r.path) || 'Project'} onChange={(e) => patch({ label: e.target.value })} />}</Field>
        {plain ? <p className="hint" data-testid="repo-plain">{PLAIN_NOTE}</p> : <Field label="Base branch">{(id) => <select id={id} className="mono" value={r.base} disabled={!branches} onChange={(e) => patch({ base: e.target.value })}>{[...new Set([r.base, ...(branches ?? [])])].map((b) => <option key={b} value={b}>{b}</option>)}</select>}</Field>}
      </div>
      {!plain && <Field label="Git host">
        {(id) => <><select id={id} value={r.forge ?? ''} onChange={(e) => patch({ forge: (e.target.value || undefined) as CodeForge | undefined })}><option value="">Detect from the remote (default)</option>{(Object.keys(CODE_FORGE_LABELS) as CodeForge[]).map((k) => <option key={k} value={k}>{CODE_FORGE_LABELS[k]}</option>)}</select><span className="hint">Pick this only for a self-hosted server the remote's name does not give away. Pull requests open through that host's own command-line tool (gh, glab, az, tea) signed in on this Mac; Bitbucket has none, so its tasks end on the branch.</span></>}
      </Field>}
      {!plain && logins.length > 0 && <Field label="GitHub account">
        {(id) => <><Select id={id} label="GitHub account" value={r.ghUser ?? ''} options={[{ value: '', label: 'The owner\'s account from Source control, else the active gh login' }, ...logins.map((l) => ({ value: l, label: l }))]} onChange={(v) => patch({ ghUser: v || undefined })} /><span className="hint">Pull request work and this repo's sessions run `gh` as this login. Its token is read from gh when needed and never stored.</span></>}
      </Field>}
      {!plain && <Field label="File edits">
        {(id) => <><select id={id} value={r.permissionMode ?? 'ask'} onChange={(e) => patch({ permissionMode: e.target.value as NonNullable<CodeRepo['permissionMode']> })}><option value="ask">Ask for each edit (default)</option><option value="edits">Auto-approve in the task worktree (off by default)</option></select><span className="hint">Shell commands, pushes, web and edits outside the worktree or to sensitive files (.git*, .claude, .env*, package.json, lockfiles, scripts/, Makefile) still ask.</span></>}
      </Field>}
      {!plain && <Field label="Git hooks on Commit and Push buttons">
        {(id) => <><select id={id} value={r.gitHooks ? 'on' : 'off'} onChange={(e) => patch({ gitHooks: e.target.value === 'on' })}><option value="off">Skip hooks (default)</option><option value="on">Run the repo's git hooks</option></select><span className="hint">Applies to the Commit and Push buttons in a coding session's tab. A hook a worker wrote runs as you, so leave it off unless you rely on one.</span></>}
      </Field>}
      {!plain && <Field label="Project file scripts">
        {(id) => <><select id={id} value={r.projectScripts ? 'on' : 'off'} onChange={(e) => patch({ projectScripts: e.target.value === 'on' })}><option value="off">Run only when I click (default)</option><option value="on">Also run setup and settle actions by themselves</option></select><span className="hint">Actions come from .tabs/project.json in this project's folder. With this on, actions marked runOnWorktreeCreate run when you start a task in a new worktree, and runOnSettle ones when it finishes. Output appears in the session. Bot-started and untrusted sessions never run them.</span></>}
      </Field>}
      {!plain && <LayoutField r={r} />}
      <RepositoriesField r={r} />
      <Field label="Trust this project">
        {(id) => <><select id={id} value={r.trusted ? 'on' : 'off'} onChange={(e) => patch({ trusted: e.target.value === 'on' })}><option value="off">Not trusted (default)</option><option value="on">Trusted: new sessions start at Act on its own</option></select><span className="hint">Sessions you start here run without asking, except sending as you, payments, force pushes and saved secrets. You can still pick another mode per session.</span></>}
      </Field>
      <Field label="Colour">
        {(id) => <select id={id} value={r.color ?? ''} onChange={(e) => patch({ color: (e.target.value || undefined) as CodeRepo['color'] })}><option value="">Automatic</option>{PROJECT_COLORS.map((c) => <option key={c} value={c}>{c[0]!.toUpperCase() + c.slice(1)}</option>)}</select>}
      </Field>
      <Field label="Icon">
        {(id) => (
          <div className="row gap">
            <select id={id} value={!r.icon ? '' : (PROJECT_ICONS as readonly string[]).includes(r.icon) ? r.icon : '__emoji'} onChange={(e) => patch({ icon: e.target.value === '__emoji' ? '🙂' : e.target.value || undefined })}><option value="">Automatic (favicon, else a monogram)</option>{PROJECT_ICONS.map((n) => <option key={n} value={n}>{n[0]!.toUpperCase() + n.slice(1)}</option>)}<option value="__emoji">Emoji</option></select>
            {r.icon && !(PROJECT_ICONS as readonly string[]).includes(r.icon) && <input aria-label="Emoji" className="mono" size={4} maxLength={8} value={r.icon} onChange={(e) => patch({ icon: e.target.value.trim() || undefined })} />}
          </div>
        )}
      </Field>
      {!r.machineId && <Field label="Image file">
        {(id) => <><input id={id} className="mono" value={r.iconImage ?? ''} placeholder="assets/logo.png (inside the folder; empty uses its favicon)" onChange={(e) => patch({ iconImage: e.target.value.trim() || undefined })} /><span className="hint">A small image inside the project folder. It replaces the icon.</span></>}
      </Field>}
      <Field label="Pinned">
        {(id) => <select id={id} value={r.pinned ? 'on' : 'off'} onChange={(e) => patch({ pinned: e.target.value === 'on' || undefined })}><option value="off">No</option><option value="on">Yes: first in project pickers</option></select>}
      </Field>
      <Field label="Archived">
        {(id) => <><select id={id} value={r.archived ? 'on' : 'off'} onChange={(e) => patch({ archived: e.target.value === 'on' || undefined })}><option value="off">No</option><option value="on">Yes: hidden from project pickers</option></select><span className="hint">Its sessions stay in the list.</span></>}
      </Field>
      <Field label="Group checkouts">
        {(id) => <select id={id} value={r.grouping ?? ''} onChange={(e) => patch({ grouping: (e.target.value || undefined) as CodeRepo['grouping'] })}><option value="">Follow the Sessions list setting</option><option value="repository">By repository</option><option value="path">By repository path</option><option value="separate">Keep separate</option></select>}
      </Field>
      <div className="row gap"><span className="spacer" /><Button type="button" onClick={() => void removeAll()} variant="danger" size="sm" tip="Delete this project and all its sessions. The folder's files stay.">Remove with its sessions</Button><Button type="button" onClick={remove} variant="danger" size="sm" tip="Remove the project; its sessions stay">Remove</Button></div>
    </div>
  )
}

function PermissionsSection({ value: p, onChange, deny, onDeny }: { value: CodePermissions; onChange(p: CodePermissions): void; deny: string; onDeny(text: string): void }) {
  const [entry, setEntry] = useState('')
  const set = (x: Partial<CodePermissions>) => onChange({ ...p, ...x })
  const add = () => { set({ allowedTools: addTool(p.allowedTools, entry) }); setEntry('') }
  return (
    <section className="stack gap-3">
      <h3 className="code-group">Permissions</h3>
      <Field label="When a session wants to act">
        {(id) => <><select id={id} value={p.mode} onChange={(e) => set({ mode: e.target.value as CodePermissions['mode'] })}>{MODES.map((m) => <option key={m.value} value={m.value}>{m.label} ({m.hint})</option>)}</select><span className="hint">Force-push and hard reset always ask.</span></>}
      </Field>
      <Field label="Terminal approvals">
        {(id) => <><select id={id} value={p.agentDecides ? 'agent' : 'ask'} onChange={(e) => set({ agentDecides: e.target.value === 'agent' })}><option value="agent">Agent decides, asks you only for real decisions</option><option value="ask">Ask me for every approval</option></select><span className="hint">Live terminal sessions. Every auto-decision is logged on the session.</span></>}
      </Field>
      {p.mode === 'allowed' && (
        <Field label="Allowed tools">
          {(id) => (
            <div className="stack gap-2">
              <div className="row gap wrap">
                {p.allowedTools.map((t) => <span key={t} className="badge mono">{t} <Button type="button" aria-label={`Remove ${t}`} onClick={() => set({ allowedTools: p.allowedTools.filter((x) => x !== t) })} size="sm">×</Button></span>)}
                {p.allowedTools.length === 0 && <span className="hint">None yet: everything but reading asks.</span>}
              </div>
              <div className="row gap">
                <input id={id} className="grow mono" list="code-tool-suggestions" value={entry} placeholder="Pick or type a tool or command, like git or Edit" onChange={(e) => setEntry(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
                <datalist id="code-tool-suggestions">{TOOL_SUGGESTIONS.filter((t) => !p.allowedTools.includes(t)).map((t) => <option key={t} value={t} />)}</datalist>
                <Button type="button" disabled={!entry.trim()} onClick={add} size="sm">Add</Button>
              </div>
            </div>
          )}
        </Field>
      )}
      <Field label="Extra deny rules">
        {(id) => <><textarea id={id} className="mono" rows={4} value={deny} placeholder={'Bash(rm -rf *)\nRead(./secrets/**)'} spellCheck={false} onChange={(e) => onDeny(e.target.value)} /><span className="hint">One Claude Code rule per line, like Bash(rm -rf *). Every session refuses these on top of Tabs's own list. Up to {DENY_RULES_MAX}.</span></>}
      </Field>
    </section>
  )
}
