import type { AcpAgentView, CliCommandStatus, ProviderUpdateState } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { acpApi } from '../../plugins/acp-engine/api'
import { Banner, Button, Checkbox } from '../../ui'
import { agyStep, initialPicks, newlyDetected } from './codingAgentsLogic'
import { t } from '../../../../shared/i18n'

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
      <section className="stack gap-2" aria-label={t('Antigravity')}>
        <div className="row gap"><b className="grow">{t('Antigravity (unverified)')}</b>{step === 3 ? <span>{t('Ready')}</span> : null}</div>
        {step < 3 && (
          <ol className="stack gap-2">
            <li>{step > 1 ? (agy?.owner === 'managed' ? t('Installed (Tabs’ own copy).') : t('Installed.')) : <>{t('Install:')} <Button size="sm" loading={running} onClick={() => void guard(async () => setState(await api.providerUpdateRun('antigravity', 'install')))}>{t('Install')}</Button> {t('runs Google’s installer; if it fails, Tabs downloads Google’s runtime and checks it.')} <code className="mono">{agy?.installCommand}</code></>}
              {running && <> <Button size="sm" variant="ghost" onClick={() => void api.providerUpdateCancel().then(setState)}>{t('Cancel')}</Button></>}
              {state?.job?.ids.includes('antigravity') && <pre className="mono hint" aria-label={t('Install log')}>{state.job.log.slice(-6).join('\n')}</pre>}
            </li>
            {step >= 2 && <li>{t('Sign in: run')} <code className="mono">agy</code> {t('in Terminal and sign in with Google. Tabs keeps no key. Then')} <Button size="sm" variant="primary" onClick={() => void add('antigravity')}>{t('Add Antigravity')}</Button></li>}
          </ol>
        )}
        {agy?.owner === 'managed' && <div><Button size="sm" variant="ghost" onClick={() => void guard(() => api.removeAgyRuntime())}>{t('Remove downloaded runtime')}</Button></div>}
      </section>
      {others.length > 0 && (
        <section className="stack gap-2" aria-label={t('Other agents on this Mac')}>
          <b>{t('Other agents on this Mac')}</b>
          {others.map((o) => <div key={o.id} className="row gap"><span className="grow">{o.name} <span className="hint">{found.find((f) => f.id === o.id)?.path}</span></span><Button size="sm" onClick={() => void add(o.id)}>{t('Add')}</Button></div>)}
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
    <section className="stack gap-2" aria-label={t('tabs command')}>
      <b>{t('tabs command')}</b>
      <div className="row gap"><span className="grow">{st.installed ? `Installed at ${st.path}, which is not on your PATH.` : t('Open folders and start sessions from a terminal.')}</span>
        {!st.installed ? <Button size="sm" onClick={() => void run(cli.install, 'Installed.')}>{t('Install')}</Button> : <Button size="sm" onClick={() => void run(cli.addToPath, 'Added to your shell startup file. Open a new terminal.')}>{t('Add to PATH')}</Button>}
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
  const [withChats, setWithChats] = useState(false) // T3 also brings the conversations; here it is a choice, off until ticked
  useEffect(() => { void api.importScan().then((r) => { setRows(r.projects); setPicks(new Set(initialPicks(r.projects))) }).catch(() => setRows([])) }, [])
  if (!rows?.length) return null
  const go = async () => { setBusy(true); try { const r = await api.importProjects([...picks], withChats); setMsg(`Added ${r.added.length} project${r.added.length === 1 ? '' : 's'}${r.conversations ? `, imported ${r.conversations.imported} conversation${r.conversations.imported === 1 ? '' : 's'}${r.conversations.skipped ? ` (${r.conversations.skipped} skipped)` : ''}` : ''}${r.refused.length ? `, ${r.refused.length} could not be added` : ''}.`); setRows((x) => x?.filter((p) => !r.added.includes(p.path)) ?? null); setPicks(new Set()) } catch (e) { setMsg(errText(e)) } finally { setBusy(false) } }
  return (
    <section className="stack gap-2" aria-label={t('Import projects')}>
      <b>{t('Import projects')}</b>
      <span className="hint">{t('Folders you used with Claude Code or Codex. Active in the last 30 days with three or more conversations are ticked.')}</span>
      {rows.map((r) => <Checkbox key={r.path} checked={picks.has(r.path)} label={`${r.label} (${r.conversations} conversation${r.conversations === 1 ? '' : 's'}) ${r.path}`} onChange={(on) => setPicks((s) => { const n = new Set(s); if (on) n.add(r.path); else n.delete(r.path); return n })} />)}
      <Checkbox checked={withChats} label={t('Also import their 10 most recent conversations (kept as stopped, owner-only threads; nothing runs)')} onChange={setWithChats} />
      <div className="row gap"><Button size="sm" variant="primary" loading={busy} disabled={!picks.size} onClick={() => void go()}>{t('Import selected')}</Button>{msg && <span className="hint">{msg}</span>}</div>
    </section>
  )
}
