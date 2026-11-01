import { DEFAULT_CODE_PERMISSIONS, type CodeConfig, type CodePermissions, type CodeRepo } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText } from '../../api'
import { useApp } from '../../context'
import { codeApi, type CodeWorktree } from '../../lib/code/api'
import { addTool, MODES, TOOL_SUGGESTIONS } from '../../lib/code/permissions'
import { Banner, Field, Spinner } from '../../ui'
import { useCodeConfig } from './hooks'

const AUTH: { value: CodeConfig['auth']; label: string }[] = [
  { value: 'cli', label: 'Your Claude login (subscription)' },
  { value: 'apiKey', label: 'Anthropic API key (optional)' },
]
const base = (p: string) => p.replace(/\/+$/, '').split('/').pop() ?? ''
const newRepo = (): CodeRepo => ({ id: `repo-${Math.random().toString(36).slice(2, 8)}`, path: '', label: '', base: 'origin/main' })

/** Repos, permissions and the app's global limits; one Save sends the whole config. */
export function ReposSettings() {
  const { agents } = useApp()
  const { config, reload } = useCodeConfig()
  const [draft, setDraft] = useState<CodeConfig | null>(null)
  const [saved, setSaved] = useState(0) // bumps after a save so worktree lists reload
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [ok, setOk] = useState(false)
  useEffect(() => { if (config && !draft) setDraft(config) }, [config, draft])
  if (!draft) return <Spinner label="Loading…" />
  const bots = agents.filter((a) => a.kind === 'bot')
  const num = (k: 'maxBudgetUsd' | 'idleCloseMin' | 'stallMin' | 'turnCapMin') => (v: string) => setDraft({ ...draft, [k]: Number(v) })
  const patch = (id: string, p: Partial<CodeRepo>) => { setOk(false); setDraft({ ...draft, repos: draft.repos.map((r) => (r.id === id ? { ...r, ...p } : r)) }) }
  const save = async () => {
    setBusy(true); setErr(null); setOk(false)
    try {
      const out = await codeApi.putConfig({ ...draft, repos: draft.repos.map((r) => ({ ...r, label: r.label.trim() || base(r.path), path: r.path.trim() })) })
      setDraft(out); setSaved((n) => n + 1); setOk(true); void reload()
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const number = (label: string, k: Parameters<typeof num>[0], hint?: string) => (
    <Field label={label}>{(id) => <><input id={id} type="number" min={0} step="any" value={draft[k] ?? (k === 'stallMin' ? 5 : k === 'turnCapMin' ? 120 : '')} onChange={(e) => num(k)(e.target.value)} />{hint && <span className="hint desc">{hint}</span>}</>}</Field>
  )
  return (
    <div className="stack gap-4">
      <section className="stack gap-3">
        <h3 className="code-group">Repos</h3>
        {draft.repos.length === 0 && <p className="hint">No repos yet. Add the folder of a git repo to start sessions in it.</p>}
        {draft.repos.map((r) => <RepoCard key={r.id} r={r} saved={saved} patch={(p) => patch(r.id, p)} remove={() => { setOk(false); setDraft({ ...draft, repos: draft.repos.filter((x) => x.id !== r.id) }) }} />)}
        <div><button type="button" className="btn sm" onClick={() => { setOk(false); setDraft({ ...draft, repos: [...draft.repos, newRepo()] }) }}>Add repo</button></div>
      </section>
      <section className="stack gap-3">
        <h3 className="code-group">Limits</h3>
        <div className="code-grid">
          {number('Budget per session (USD)', 'maxBudgetUsd')}
          {number('Close idle sessions after (min)', 'idleCloseMin')}
          {number('Stop a silent session after (min)', 'stallMin')}
          {number('Max minutes per turn', 'turnCapMin')}
        </div>
        <Field label="Sign in with">
          {(id) => <><select id={id} value={draft.auth} onChange={(e) => setDraft({ ...draft, auth: e.target.value as CodeConfig['auth'] })}>{AUTH.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</select><span className="hint">{draft.auth === 'cli' ? 'Sessions use the Claude account you are logged in to in the Claude CLI. No key is passed.' : 'Sessions bill the Anthropic API key saved in Settings.'}</span></>}
        </Field>
        <Field label="Session terminal">
          {(id) => <><select id={id} aria-label="Session terminal" value={draft.interactive !== false ? 'live' : 'headless'} onChange={(e) => { setOk(false); setDraft({ ...draft, interactive: e.target.value === 'live' }) }}><option value="headless">Headless (Bot tracks turns and approvals)</option><option value="live">Live CLI in a terminal (watch and type)</option></select><span className="hint">{draft.interactive ? 'Claude Code, Cursor and Codex run as their real terminal apps. Approvals happen in the terminal, and the Bot only hears back when the CLI exits. Needs tmux and your Claude login.' : 'Sessions run without a terminal app; Computer shows a text log.'}</span></>}
        </Field>
        <Field label="Claude CLI path">
          {(id) => <><input id={id} type="text" value={draft.cliPath ?? ''} placeholder="Auto-detect" onChange={(e) => { setOk(false); setDraft({ ...draft, cliPath: e.target.value.trim() || undefined }) }} /><span className="hint">Found automatically on your PATH, in ~/.local/bin, or in Homebrew. Set this only if detection fails.</span></>}
        </Field>
        <Field label="Default Bot for sessions started here">
          {(id) => <select id={id} value={draft.defaultAgentId ?? ''} onChange={(e) => setDraft({ ...draft, defaultAgentId: e.target.value || undefined })}><option value="">Main</option>{bots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
        </Field>
      </section>
      <PermissionsSection value={draft.permissions ?? DEFAULT_CODE_PERMISSIONS} onChange={(permissions) => { setOk(false); setDraft({ ...draft, permissions }) }} />
      {err && <Banner kind="error">{err}</Banner>}
      <div className="row gap">
        <button type="button" className="btn primary" disabled={busy} aria-busy={busy} onClick={() => void save()}>Save</button>
        {ok && <span className="hint" role="status">Saved</span>}
      </div>
    </div>
  )
}

function RepoCard({ r, saved, patch, remove }: { r: CodeRepo; saved: number; patch(p: Partial<CodeRepo>): void; remove(): void }) {
  const [wts, setWts] = useState<CodeWorktree[] | null>(null)
  useEffect(() => {
    setWts(null)
    codeApi.worktrees(r.id).then(setWts).catch(() => setWts([])) // an unsaved repo has none yet
  }, [r.id, saved])
  const pick = async () => {
    const p = await window.desktop.pickFolder()
    if (p) patch({ path: p, ...(r.label ? {} : { label: base(p) }) })
  }
  const target = r.mergeInto ?? ''
  return (
    <div className="card code-repo">
      <div className="code-grid">
        <Field label="Folder">
          {(id) => (
            <div className="row gap">
              <input id={id} className="grow mono" value={r.path} placeholder="/Users/you/project" onChange={(e) => patch({ path: e.target.value })} />
              <button type="button" className="btn sm" onClick={() => void pick()}>Pick folder</button>
            </div>
          )}
        </Field>
        <Field label="Name">{(id) => <input id={id} value={r.label} placeholder={base(r.path) || 'Project'} onChange={(e) => patch({ label: e.target.value })} />}</Field>
        <Field label="Base branch">{(id) => <input id={id} className="mono" value={r.base} onChange={(e) => patch({ base: e.target.value })} />}</Field>
        <Field label="Merge into">
          {(id) => (
            <select id={id} value={target} disabled={!wts} onChange={(e) => patch({ mergeInto: e.target.value || undefined })}>
              <option value="">Nowhere (QA only)</option>
              {target && !wts?.some((w) => w.path === target) && <option value={target}>Unknown ({target})</option>}
              {wts?.map((w) => <option key={w.path} value={w.path}>{w.branch || w.path} ({w.path})</option>)}
            </select>
          )}
        </Field>
        <Field label="QA command">{(id) => <input id={id} className="mono" value={r.qa ?? ''} placeholder="Detected from package.json" onChange={(e) => patch({ qa: e.target.value || undefined })} />}</Field>
      </div>
      <div className="row"><span className="spacer" /><button type="button" className="btn sm danger" onClick={remove}>Remove</button></div>
    </div>
  )
}

function PermissionsSection({ value: p, onChange }: { value: CodePermissions; onChange(p: CodePermissions): void }) {
  const [entry, setEntry] = useState('')
  const [asking, setAsking] = useState(false)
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
                {p.allowedTools.map((t) => <span key={t} className="badge mono">{t} <button type="button" className="btn sm" aria-label={`Remove ${t}`} onClick={() => set({ allowedTools: p.allowedTools.filter((x) => x !== t) })}>×</button></span>)}
                {p.allowedTools.length === 0 && <span className="hint">None yet: everything but reading asks.</span>}
              </div>
              <div className="row gap">
                <input id={id} className="grow mono" list="code-tool-suggestions" value={entry} placeholder="Pick or type a tool or command, like git or Edit" onChange={(e) => setEntry(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
                <datalist id="code-tool-suggestions">{TOOL_SUGGESTIONS.filter((t) => !p.allowedTools.includes(t)).map((t) => <option key={t} value={t} />)}</datalist>
                <button type="button" className="btn sm" disabled={!entry.trim()} onClick={add}>Add</button>
              </div>
            </div>
          )}
        </Field>
      )}
      <label className="row gap">
        <input type="checkbox" checked={p.skipPermissions || asking} onChange={(e) => { if (!e.target.checked) { setAsking(false); set({ skipPermissions: false }) } else setAsking(true) }} />
        <span>Skip permission prompts</span>
      </label>
      {asking && !p.skipPermissions && (
        <div className="card stack gap-2" role="alertdialog" aria-label="Skip permission prompts">
          <p>Sessions will run everything without asking, except force-push and hard reset. Only turn this on for repos you trust.</p>
          <div className="row gap">
            <button type="button" className="btn sm danger" onClick={() => { set({ skipPermissions: true }); setAsking(false) }}>Skip prompts</button>
            <button type="button" className="btn sm" onClick={() => setAsking(false)}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  )
}
