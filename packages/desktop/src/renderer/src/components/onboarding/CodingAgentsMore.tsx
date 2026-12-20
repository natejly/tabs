import type { AcpAgentView, CliCommandStatus, ProviderUpdateState } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { acpApi } from '../../plugins/acp-engine/api'
import { Banner, Button, Checkbox } from '../../ui'
import { agyStep, initialPicks, newlyDetected } from './codingAgentsLogic'

/** The rest of T3's Welcome > Agents: Antigravity, the other agents on this Mac, the `tabs` command's Add to PATH, and the project import step. Unverified: no Google account or real agent here. */
export function CodingAgentsMore() {
  const [agents, setAgents] = useState<AcpAgentView[]>([])
  const [found, setFound] = useState<{ id: string; name: string; path: string }[]>([])
  const [state, setState] = useState<ProviderUpdateState | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(async () => {
    const [a, d, s] = await Promise.all([acpApi.agents(true).catch(() => null), api.detectedAgents().catch(() => null), api.providerUpdates(true).catch(() => null)])
    if (a) setAgents(a.agents)
    if (d) setFound(d.agents)
    if (s) setState(s)
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => { // while Antigravity installs, follow its log
    if (!state?.job || state.job.done) return
    const t = setInterval(() => void api.providerUpdates().then(setState).catch(() => {}), 1500)
    return () => clearInterval(t)
  }, [state?.job])
  const guard = async (f: () => Promise<unknown>) => { setErr(null); try { await f() } catch (e) { setErr(errText(e)) } await load() }
  const add = (preset: string) => guard(() => acpApi.save([...agents.map((a) => ({ id: a.id, ...(a.preset ? { preset: a.preset } : { command: a.command }), ...(a.displayName ? { name: a.displayName } : {}), ...(a.signIn ? { signIn: a.signIn } : {}), ...(a.project ? { project: a.project } : {}), ...(a.location ? { location: a.location } : {}), ...(a.launchArgs ? { launchArgs: a.launchArgs } : {}), enabled: a.enabled })), { preset, enabled: true }]))

  const agy = state?.rows.find((r) => r.id === 'antigravity')
  const agyAdded = agents.some((a) => a.preset === 'antigravity' && a.enabled)
  const step = agyStep(!!agy?.installed, agyAdded)
  const running = !!state?.job && !state.job.done && state.job.ids.includes('antigravity')
  const others = newlyDetected(found, agents)
  return (
    <>
      <section className="stack gap-2" aria-label="Antigravity">
        <div className="row gap"><b className="grow">Antigravity (unverified)</b>{step === 3 ? <span>Ready</span> : null}</div>
        {step < 3 && (
          <ol className="stack gap-2">
            <li>{step > 1 ? `Installed${agy?.owner === 'managed' ? ' (Tabs’ own copy)' : ''}.` : <>Install: <Button size="sm" loading={running} onClick={() => void guard(async () => setState(await api.providerUpdateRun('antigravity', 'install')))}>Install</Button> runs Google{'’'}s installer; if it fails, Tabs downloads Google{'’'}s runtime and checks it. <code className="mono">{agy?.installCommand}</code></>}
              {running && <> <Button size="sm" variant="ghost" onClick={() => void api.providerUpdateCancel().then(setState)}>Cancel</Button></>}
              {state?.job?.ids.includes('antigravity') && <pre className="mono hint" aria-label="Install log">{state.job.log.slice(-6).join('\n')}</pre>}
            </li>
            {step >= 2 && <li>Sign in: run <code className="mono">agy</code> in Terminal and sign in with Google. Tabs keeps no key. Then <Button size="sm" variant="primary" onClick={() => void add('antigravity')}>Add Antigravity</Button></li>}
          </ol>
        )}
        {agy?.owner === 'managed' && <div><Button size="sm" variant="ghost" onClick={() => void guard(() => api.removeAgyRuntime())}>Remove downloaded runtime</Button></div>}
      </section>
      {others.length > 0 && (
        <section className="stack gap-2" aria-label="Other agents on this Mac">
          <b>Other agents on this Mac</b>
          {others.map((o) => <div key={o.id} className="row gap"><span className="grow">{o.name} <span className="hint">{found.find((f) => f.id === o.id)?.path}</span></span><Button size="sm" onClick={() => void add(o.id)}>Add</Button></div>)}
        </section>
      )}
      <AddToPath />
      <ImportProjects />
      {err && <Banner kind="error">{err}</Banner>}
    </>
  )
}

/** The `tabs` command: install it, and Add to PATH when it is not on the shell's PATH yet (T3's Welcome "Add to PATH"). Same desktop calls as Settings > About. */
function AddToPath() {
  const cli = window.desktop?.cliCommand
  const [st, setSt] = useState<CliCommandStatus | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const load = useCallback(() => { void cli?.status().then(setSt).catch(() => {}) }, [cli])
  useEffect(load, [load])
  if (!cli || !st?.available || st.foreign) return null
  const run = async (f: () => Promise<{ ok: boolean; error?: string }>, done: string) => { const r = await f().catch((e) => ({ ok: false, error: errText(e) })); setMsg(r.ok ? done : r.error ?? 'Failed'); load() }
  if (st.installed && st.onPath) return null
  return (
    <section className="stack gap-2" aria-label="tabs command">
      <b>tabs command</b>
      <div className="row gap"><span className="grow">{st.installed ? `Installed at ${st.path}, which is not on your PATH.` : 'Open folders and start sessions from a terminal.'}</span>
        {!st.installed ? <Button size="sm" onClick={() => void run(cli.install, 'Installed.')}>Install</Button> : <Button size="sm" onClick={() => void run(cli.addToPath, 'Added to your shell startup file. Open a new terminal.')}>Add to PATH</Button>}
      </div>
      {msg && <span className="hint">{msg}</span>}
    </section>
  )
}

/** Projects you already used with Claude Code or Codex: busy, recent ones are ticked (T3's import step). Only the folders are added; no conversation is copied. */
function ImportProjects() {
  const [rows, setRows] = useState<{ path: string; label: string; conversations: number; lastUsedAt: number; preselected: boolean }[] | null>(null)
  const [picks, setPicks] = useState<Set<string>>(new Set())
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { void api.importScan().then((r) => { setRows(r.projects); setPicks(new Set(initialPicks(r.projects))) }).catch(() => setRows([])) }, [])
  if (!rows?.length) return null
  const go = async () => { setBusy(true); try { const r = await api.importProjects([...picks]); setMsg(`Added ${r.added.length} project${r.added.length === 1 ? '' : 's'}${r.refused.length ? `, ${r.refused.length} could not be added` : ''}.`); setRows((x) => x?.filter((p) => !r.added.includes(p.path)) ?? null); setPicks(new Set()) } catch (e) { setMsg(errText(e)) } finally { setBusy(false) } }
  return (
    <section className="stack gap-2" aria-label="Import projects">
      <b>Import projects</b>
      <span className="hint">Folders you used with Claude Code or Codex. Active in the last 30 days with three or more conversations are ticked. Only the folders are added.</span>
      {rows.map((r) => <Checkbox key={r.path} checked={picks.has(r.path)} label={`${r.label} (${r.conversations} conversation${r.conversations === 1 ? '' : 's'}) ${r.path}`} onChange={(on) => setPicks((s) => { const n = new Set(s); if (on) n.add(r.path); else n.delete(r.path); return n })} />)}
      <div className="row gap"><Button size="sm" variant="primary" loading={busy} disabled={!picks.size} onClick={() => void go()}>Import selected</Button>{msg && <span className="hint">{msg}</span>}</div>
    </section>
  )
}
