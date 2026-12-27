import { useCallback, useEffect, useState } from 'react'
import { errText } from '../../api'
import { useApp } from '../../context'
import { runOAuth } from '../../lib/apps'
import { MoreBlocks, Sec } from '../../pages/common'
import { registerCodingServerDialog } from '../../lib/plugins'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Button, Checkbox, Field, Modal, Segmented, Select, Skeleton, Switch, askConfirm } from '../../ui'
import { codeApi } from '../claude-code/api'
import { useCodeConfig } from '../coding/hooks'
import { schemaPatch } from '../SchemaSettings'
import { codeMcpApi, formOf, type AgentSignIn, type Found, type McpForm, type McpRow, type Vars } from './api'
import { t, tn } from '../../../../shared/i18n'
import { t as tr } from '../../../../shared/i18n'
import { SecretSourceInput } from '../secrets/SecretSourceInput'

type Data = Awaited<ReturnType<typeof codeMcpApi.list>>
const sub = (r: McpRow): string => (r.type === 'stdio' ? [r.command, ...(r.args ?? [])].join(' ') : r.url ?? '')
const STATE = { 'signed-in': 'Signed in', 'needs-signin': 'Needs sign-in', 'needs-scope': 'Needs more access' } as const

/** Name/value rows (environment variables or headers). A saved secret shows as "Saved" and is sent as null (kept) until retyped. */
function VarRows({ rows, onChange, what }: { rows: { name: string; value: string; secret: boolean; kept: boolean }[]; onChange(r: { name: string; value: string; secret: boolean; kept: boolean }[]): void; what: string }) {
  const set = (i: number, p: Partial<(typeof rows)[number]>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...p } : r)))
  return (
    <div className="stack gap">
      {rows.map((r, i) => (
        <div key={i} className="row gap">
          <input aria-label={`${what} name`} placeholder={t('NAME')} value={r.name} onChange={(e) => set(i, { name: e.target.value })} />
          <SecretSourceInput label={`${what} value`} value={r.value} onChange={(v) => set(i, { value: v, kept: false })} input={(p) => <input aria-label={`${what} value`} type={r.secret ? 'password' : 'text'} placeholder={r.kept ? t('Saved') : t('value or ${VAR}')} value={p.value} onChange={(e) => p.onChange(e.target.value)} />} />
          <Checkbox checked={r.secret} label={t('Secret')} onChange={(v) => set(i, { secret: v })} />
          <Button size="sm" variant="ghost" icon="x" aria-label={`Remove ${what.toLowerCase()}`} onClick={() => onChange(rows.filter((_, j) => j !== i))} />
        </div>
      ))}
      <div><Button size="sm" icon="plus" onClick={() => onChange([...rows, { name: '', value: '', secret: false, kept: false }])}>{t('Add {v0}', { v0: what.toLowerCase() })}</Button></div>
    </div>
  )
}
const rowsOf = (v?: Vars) => Object.entries(v ?? {}).map(([name, x]) => ({ name, value: x.valueRedacted ? '' : x.value, secret: !!x.secret, kept: !!x.valueRedacted }))
const varsOf = (rows: ReturnType<typeof rowsOf>): NonNullable<McpForm['env']> => Object.fromEntries(rows.filter((r) => r.name.trim()).map((r) => [r.name.trim(), { value: r.kept ? null : r.value, secret: r.secret }]))

/** Add or edit one server. Editing what runs voids the approval (the server says so on save). */
function ServerDialog({ row, seed, onClose, onSaved }: { row?: McpRow; seed?: McpForm; onClose(): void; onSaved(): void }) {
  const { config } = useCodeConfig()
  const [type, setType] = useState<'stdio' | 'http'>(row?.type ?? seed?.type ?? 'http')
  const [name, setName] = useState(row?.name ?? seed?.name ?? '')
  const [command, setCommand] = useState(row?.command ?? seed?.command ?? '')
  const [args, setArgs] = useState((row?.args ?? seed?.args ?? []).join('\n'))
  const [env, setEnv] = useState(row ? rowsOf(row.env) : Object.entries(seed?.env ?? {}).map(([n, v]) => ({ name: n, value: v.value ?? '', secret: !!v.secret, kept: false })))
  const [url, setUrl] = useState(row?.url ?? seed?.url ?? '')
  const [headers, setHeaders] = useState(row ? rowsOf(row.headers) : Object.entries(seed?.headers ?? {}).map(([n, v]) => ({ name: n, value: v.value ?? '', secret: !!v.secret, kept: false })))
  const [clientId, setClientId] = useState(row?.clientId ?? '')
  const [clientSecret, setClientSecret] = useState('')
  const [projects, setProjects] = useState<string[]>(row?.projects ?? [])
  const [muted, setMuted] = useState(!!row?.muted)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true); setErr(null)
    try {
      const body: McpForm = { name: name.trim(), type, projects, muted, ...(type === 'stdio' ? { command: command.trim(), args: args.split('\n').map((a) => a.trim()).filter(Boolean), env: varsOf(env) } : { url: url.trim(), headers: varsOf(headers), clientId, ...(clientSecret ? { clientSecret } : {}) }), ...(seed?.from ? { from: seed.from } : {}) }
      if (row) await codeMcpApi.edit(row.id, body); else await codeMcpApi.add(body)
      onSaved(); onClose()
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const repos = config?.repos ?? []
  return (
    <Modal title={row ? `Edit ${row.name}` : t('Add a custom server')} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" loading={busy} disabled={!name.trim()} onClick={() => void save()}>{row ? t('Save') : t('Add')}</Button></>}>
      <div className="stack gap">
        {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
        {!row && <Segmented label={t('Kind of server')} value={type} options={[{ value: 'http', label: t('Web address') }, { value: 'stdio', label: t('Local command') }]} onChange={setType} />}
        <Field label={t('Name')}>{(id) => <input id={id} value={name} disabled={!!row} placeholder={t('docs')} onChange={(e) => setName(e.target.value)} />}</Field>
        {type === 'stdio' ? (
          <>
            <Field label={t('Command')}>{(id) => <input id={id} value={command} placeholder={t('npx')} onChange={(e) => setCommand(e.target.value)} />}</Field>
            <Field label={t('Arguments (one per line)')}>{(id) => <textarea id={id} rows={3} placeholder={t('-y\nsome-mcp-server')} value={args} onChange={(e) => setArgs(e.target.value)} />}</Field>
            <p className="hint">{t('Put keys and passwords in Environment variables below, not in the arguments.')}</p>
            <Field label={t('Environment variables')}><VarRows rows={env} onChange={setEnv} what="Variable" /></Field>
          </>
        ) : (
          <>
            <Field label={t('URL')}>{(id) => <input id={id} value={url} placeholder={t('https://example.com/mcp')} onChange={(e) => setUrl(e.target.value)} />}</Field>
            <Field label={t('Headers')}><VarRows rows={headers} onChange={setHeaders} what="Header" /></Field>
            <Field label={t('OAuth client ID (only if the server asks for one)')}>{(id) => <input id={id} value={clientId} onChange={(e) => setClientId(e.target.value)} />}</Field>
            {clientId && <Field label={t('Client secret (optional)')}>{(id) => <SecretSourceInput id={id} label={t('Client secret')} value={clientSecret} onChange={setClientSecret} input={(p) => <input id={id} type="password" value={p.value} placeholder={row?.hasClientSecret ? t('Saved') : ''} onChange={(e) => p.onChange(e.target.value)} />} />}</Field>}
          </>
        )}
        <p className="hint">{t('Write ${NAME}, ${NAME:-default} or ${env:NAME} to read a value from your environment when a session starts. A server naming an unset variable is left out.')}</p>
        <Field label={t('Projects')}>
          <div className="stack">
            <Checkbox checked={projects.length === 0} label={t('Every project')} onChange={() => setProjects([])} />
            {repos.map((r) => <Checkbox key={r.id} checked={projects.includes(r.id)} label={r.label || r.path} onChange={(v) => setProjects(v ? [...projects, r.id] : projects.filter((p) => p !== r.id))} />)}
          </div>
        </Field>
        {type === 'http' && <Checkbox checked={!muted} label={t('Tell the session when this server needs a sign-in')} onChange={(v) => setMuted(!v)} />}
      </div>
    </Modal>
  )
}

/** The approval: names the server, what it runs and (for a URL) its tools. Only this click lets sessions use it. */
function ApproveDialog({ row, onClose, onDone }: { row: McpRow; onClose(): void; onDone(): void }) {
  const [tools, setTools] = useState<string[] | null | undefined>(undefined)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { void codeMcpApi.tools(row.id).then((r) => setTools(r.tools), () => setTools(null)) }, [row.id])
  const go = async () => { try { const { signature } = await codeMcpApi.signature(row.id); await codeMcpApi.approve(row.id, signature); onDone(); onClose() } catch (e) { setErr(errText(e)) } }
  return (
    <Modal title={`Let coding sessions use ${row.name}?`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" onClick={() => void go()}>{t('Approve {name}', { name: row.name })}</Button></>}>
      <div className="stack gap">
        {err && <Banner kind="error">{err}</Banner>}
        <p>{row.type === 'stdio' ? t('Sessions will start this program on this Mac, outside Tabs\'s sandbox:') : t('Sessions will connect to this address:')}</p>
        <p className="mono">{sub(row)}</p>
        {tools === undefined ? <Skeleton lines={2} /> : tools ? <><p>{tn(tools.length, 'It offers {n} tool:', 'It offers {n} tools:')}</p><p className="mono">{tools.join(', ') || 'none'}</p></> : <p className="hint">{t('Tabs does not start a program just to list its tools. Each call still asks you while a session is in Normal mode, and a session that read untrusted content asks every time.')}</p>}
        <p className="hint">{t('If you change what it runs, you approve it again.')}</p>
      </div>
    </Modal>
  )
}

/** One session's own switches over the servers' settings (and skills a session should not see). */
function ThreadSwitches() {
  const [list, setList] = useState<{ id: string; label: string }[]>([])
  const [sid, setSid] = useState('')
  const [t, setT] = useState<Awaited<ReturnType<typeof codeMcpApi.thread>> | null>(null)
  const [skills, setSkills] = useState<string[]>([])
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { void codeApi.sessions().then((l) => setList(l.slice(0, 50).map((s) => ({ id: s.id, label: s.title || s.id })))).catch(() => {}) }, [])
  useEffect(() => {
    if (!sid) { setT(null); return }
    void codeMcpApi.thread(sid).then(setT, (e) => setErr(errText(e)))
    void codeApi.session(sid).then((s) => setSkills((s as { caps?: { skills?: string[] } }).caps?.skills ?? []), () => setSkills([]))
  }, [sid])
  const patch = async (b: Parameters<typeof codeMcpApi.setThread>[1]) => { try { await codeMcpApi.setThread(sid, b); setT(await codeMcpApi.thread(sid)) } catch (e) { setErr(errText(e)) } }
  return (
    <div className="stack gap">
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <Select label={tr('Coding session')} value={sid} placeholder={tr('Choose a session')} options={list.map((s) => ({ value: s.id, label: s.label }))} onChange={setSid} />
      {t && t.servers.map((s) => (
        <SettingRow key={s.id} label={s.name} desc={s.approved ? (s.own ? tr('On for this project') : tr('Off unless switched on here')) : tr('Not approved yet')}>
          <Select label={`${s.name} in this session`} value={s.on === null ? 'follow' : s.on ? 'on' : 'off'} options={[{ value: 'follow', label: tr('Follow its setting') }, { value: 'on', label: tr('On') }, { value: 'off', label: tr('Off') }]} disabled={!s.approved} onChange={(v) => void patch({ servers: { [s.id]: v === 'follow' ? null : v === 'on' } })} />
        </SettingRow>
      ))}
      {t && skills.length > 0 && <Field label={tr('Skills this session can use')}>
        <div className="stack">{skills.map((k) => <Checkbox key={k} checked={t.skills[k] !== false} label={k} onChange={(v) => void patch({ skills: { [k]: v ? null : false } })} />)}</div>
      </Field>}
    </div>
  )
}

/** An agent's own server that needs a browser sign-in: Claude's flow takes a pasted code, Codex's takes the final redirect URL. */
function AgentSignIns({ items }: { items: { agent: 'claude' | 'codex'; s: AgentSignIn }[] }) {
  const [run, setRun] = useState<{ agent: 'claude' | 'codex'; name: string; url?: string; out: string; jobId?: string } | null>(null)
  const [paste, setPaste] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const login = async (agent: 'claude' | 'codex', name: string) => { setErr(null); try { setRun({ agent, name, ...(await codeMcpApi.agentLogin(agent, name)) }) } catch (e) { setErr(errText(e)) } }
  const finish = async () => { try { if (run?.agent === 'codex') await codeMcpApi.codexFinish(paste); else if (run?.jobId) await codeApi.cli.jobInput(run.jobId, paste); setRun(null); setPaste('') } catch (e) { setErr(errText(e)) } }
  return (
    <>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {items.map(({ agent, s }) => <SettingRow key={`${agent}:${s.name}`} label={s.name} desc={`${agent === 'claude' ? 'Claude' : 'Codex'}: ${s.status}`}><Button size="sm" onClick={() => void login(agent, s.name)}>{t('Sign in')}</Button></SettingRow>)}
      {run && (
        <Banner kind="info" onDismiss={() => setRun(null)}>
          <div className="stack gap">
            <span>{run.url ? <>{t('Approve the sign-in for {name} in your browser:', { name: run.name })} <a href={run.url} target="_blank" rel="noreferrer">{t('open the sign-in page')}</a>.</> : run.out || t('Starting the sign-in...')}</span>
            <span className="hint">{t('On another computer, paste the address the browser ended on (or the code it shows), then Finish sign-in.')}</span>
            <div className="row gap"><input aria-label={t('Redirect URL or code')} value={paste} onChange={(e) => setPaste(e.target.value)} /><Button size="sm" disabled={!paste.trim()} onClick={() => void finish()}>{t('Finish sign-in')}</Button></div>
          </div>
        </Banner>
      )}
    </>
  )
}

/** The tools Tabs itself serves every coding session (claude-code/browsermcp.ts), in the owner's words. */
const builtIn = (): [string, string][] => [
  [t('Tabs beside the session'), t('Open a website, a dev server, a diff, a file, the terminal or the pull request beside the session, then list, switch to and close those tabs. No approval needed.')],
  [t('Live pages'), t('Show a chart or dashboard it wrote, in the transcript or as a tab beside the session. No approval needed.')],
  [t('Browser'), t('Read and use web pages in a browser tab of its own. Asks before a site you have not allowed, a send or a payment.')],
  [t('Files to you'), t('Put pictures and files from its folder in the transcript.')],
  [t('Devices'), t('See and drive the phone simulator. Acting on it follows the session permission mode.')],
  [t('Helpers'), t('Start and steer other coding sessions. Follows the session permission mode.')],
]

export function ToolsPage() {
  const { settings, patchSettings } = useApp()
  const [data, setData] = useState<Data | null>(null)
  const [agentSign, setAgentSign] = useState<Awaited<ReturnType<typeof codeMcpApi.agentSignIns>> | null>(null)
  const [dlg, setDlg] = useState<{ row?: McpRow; seed?: McpForm } | null>(null)
  const [approve, setApprove] = useState<McpRow | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const { config } = useCodeConfig()
  const share = (settings.plugins?.['code-mcp']?.share as boolean | undefined) === true
  const load = useCallback(() => { void codeMcpApi.list().then(setData, (e) => setErr(errText(e))) }, [])
  useEffect(() => registerCodingServerDialog(() => setDlg({})), [])
  useEffect(() => { load(); void codeMcpApi.agentSignIns().then(setAgentSign, () => setAgentSign(null)) }, [load])
  const act = (fn: () => Promise<unknown>) => void fn().then(load, (e) => setErr(errText(e)))
  const signIn = (r: McpRow) => act(() => runOAuth({
    listen: () => window.desktop.oauthListen(),
    start: async (redirectUri) => (await codeMcpApi.signIn(r.id, { step: 'start', redirectUri })) as { url: string },
    open: (u) => window.desktop.oauthResult(u),
    finish: (code, state, x) => { if (x.error) throw new Error(`Sign-in failed: ${x.error}`); return codeMcpApi.signIn(r.id, { step: 'finish', code, state, ...x }) },
  }))
  const remove = async (r: McpRow) => { if (await askConfirm({ title: `Remove ${r.name}?`, body: 'Sessions stop getting it. A sign-in is revoked.', confirmLabel: t('Remove'), danger: true })) act(() => codeMcpApi.remove(r.id)) }
  const attention = (data?.servers ?? []).filter((r) => r.signIn && r.signIn.state !== 'signed-in')
  const claudeNeeds = (agentSign?.claude ?? []).filter((s) => s.needsSignIn).map((s) => ({ agent: 'claude' as const, s }))
  const codexNeeds = (agentSign?.codex ?? []).filter((s) => s.needsSignIn).map((s) => ({ agent: 'codex' as const, s }))
  const repoName = (id: string) => config?.repos.find((x) => x.id === id)?.label ?? id
  return (
    <>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <Sec title={t('Tools for coding sessions')}>
        <SettingRow setting="tools.share" label={t('Share with coding sessions')} desc={t('Let coding sessions use these servers. In Normal mode they ask before each call.')}>
          <Switch checked={share} label={t('Share with coding sessions')} onChange={(v) => void patchSettings(schemaPatch('code-mcp', 'share', v) as never).catch((e) => setErr(errText(e)))} />
        </SettingRow>
      </Sec>
      <Sec title={t('Coding session servers')} setting="tools.servers">
        {!data ? <Skeleton lines={2} /> : data.servers.length === 0 ? <p className="hint">{t('No servers yet.')}</p> : data.servers.map((r) => (
          <SettingRow key={r.id} label={r.name} desc={`${sub(r)}${r.projects.length ? ` | ${r.projects.map(repoName).join(', ')}` : ''}${r.signIn ? ` | ${STATE[r.signIn.state]}` : ''}`}>
            <div className="row gap">
              {!r.approved ? <Button size="sm" variant="primary" onClick={() => setApprove(r)}>{t('Approve')}</Button> : <Switch checked={r.enabled} label={`${r.name} on`} onChange={(v) => act(() => codeMcpApi.edit(r.id, { enabled: v }))} />}
              {r.type === 'http' && (r.signIn && r.signIn.state === 'signed-in' ? <Button size="sm" variant="ghost" onClick={() => act(() => codeMcpApi.signOut(r.id))}>{t('Sign out')}</Button> : <Button size="sm" variant="ghost" onClick={() => signIn(r)}>{t('Sign in')}</Button>)}
              {r.type === 'http' && <Button size="sm" variant="ghost" onClick={() => act(() => codeMcpApi.check(r.id))}>{t('Check again')}</Button>}
              <Button size="sm" variant="ghost" onClick={() => setDlg({ row: r })}>{t('Edit')}</Button>
              <Button size="sm" variant="ghost" icon="trash" aria-label={`Remove ${r.name}`} onClick={() => void remove(r)} />
            </div>
          </SettingRow>
        ))}
      </Sec>
      <Sec title={t('Built in')}>
        <p className="hint">{t('Claude Code, Codex and ACP agents that accept HTTP servers get these from Tabs, with nothing to set up. Cursor and Grok get none.')}</p>
        {builtIn().map(([name, desc]) => <SettingRow key={name} label={name} desc={desc} />)}
      </Sec>
      {(attention.length > 0 || claudeNeeds.length > 0 || codexNeeds.length > 0) && (
        <Sec title={t('Needs sign-in')} setting="tools.signins">
          {attention.map((r) => <SettingRow key={r.id} label={r.name} desc={STATE[r.signIn!.state]}><Button size="sm" onClick={() => signIn(r)}>{t('Sign in')}</Button></SettingRow>)}
          <AgentSignIns items={[...claudeNeeds, ...codexNeeds]} />
        </Sec>
      )}
      <Sec title={t('Found in your agents')} setting="tools.found">
        {!data ? <Skeleton lines={2} /> : data.found.length === 0 ? <p className="hint">{t('Nothing new found.')}</p> : data.found.map((f: Found) => (
          <SettingRow key={f.key} label={f.name} desc={`${f.sources.map((s) => s.agent).join(', ')}${f.unsupported ? ' | this type cannot be shared' : ''}${f.valuesToEnter.length ? ` | you enter again: ${f.valuesToEnter.join(', ')}` : ''}${f.disabled ? ' | off in its agent' : ''}`}>
            <div className="row gap">
              {!f.unsupported && <Button size="sm" onClick={() => setDlg({ seed: formOf(f) })}>{t('Add')}</Button>}
              {f.sources.some((s) => s.agent === 'Claude') && <Checkbox checked={data.agentOff.includes(f.name)} label={t('Leave out of my sessions')} onChange={(v) => act(() => codeMcpApi.agentOff(f.name, v))} />}
            </div>
          </SettingRow>
        ))}
      </Sec>
      {dlg && <ServerDialog {...dlg} onClose={() => setDlg(null)} onSaved={load} />}
      {approve && <ApproveDialog row={approve} onClose={() => setApprove(null)} onDone={load} />}
    </>
  )
}

/** The page's one More group: tools for a single coding session. */
export function SessionToolsBlock() {
  return (
    <MoreBlocks>
      <Sec title={t('One session\'s tools')} setting="tools.thread">
        <p className="hint">{t('Turn a server or skill on or off for one coding session.')}</p>
        <ThreadSwitches />
        <p className="hint">{t('Claude Code and Codex get approved servers. Cursor and Grok get none.')}</p>
        <p className="hint">{t('Other agents get only servers without keys, unless the MCP gateway is on in Labs.')}</p>
      </Sec>
    </MoreBlocks>
  )
}
