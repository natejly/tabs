import type { CliCommandStatus } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, errText } from '../../api'
import { acpApi } from '../../plugins/acp-engine/api'
import { Button, Spinner } from '../../ui'
import { ChatGptPaste } from '../ChatGptPaste'
import { ExtLink } from '../ExtLink'
import { Icon } from '../icons'
import { providersChanged } from '../ModelSelect'
import { AGENT_LABEL, FIRST_AGENTS, agentSteps, enqueueSetup, newlyDetected, nextInstall, openSetupAgent, phaseOf, setupNow, TERMINAL_SIGN_IN, type AgentId, type Phase, type StepKind } from './agentSetupLogic'
import { useAgents, type SignInId } from './useAgents'
import { t } from '../../../../shared/i18n'

const copy = (text: string) => void navigator.clipboard.writeText(text).catch(() => {})
const Cmd = ({ text }: { text: string }) => <span className="setup-cmd"><code>{text}</code><Button size="sm" variant="ghost" aria-label={t('Copy {v0}', { v0: text })} onClick={() => copy(text)}>{t('Copy')}</Button></span>
const Ready = () => <span className="setup-ready"><Icon name="check" size={16} />{t('Ready')}</span>

/** One line: a name, a few words, and what to do about it. */
function Line({ title, detail, children }: { title: string; detail?: ReactNode; children?: ReactNode }) {
  return (
    <div className="setup-line">
      <div className="setup-line-text"><strong>{title}</strong>{detail && <span>{detail}</span>}</div>
      {children}
    </div>
  )
}

/**
 * Agents: Claude Code, Codex and Antigravity, then whatever else is on this computer. Set up opens one at a time with numbered Install, Sign in
 * and Paste the code steps. Installing and signing in start only from a click here (or the Set up button that opened the page).
 */
export function AgentsSection({ agent, onReady, onSettings }: { agent?: AgentId; onReady(count: number): void; onSettings(): void }) {
  const a = useAgents()
  const { data } = a
  const [queue, setQueue] = useState<AgentId[]>([])
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({})
  const [more, setMore] = useState(false)
  const [starting, setStarting] = useState(false)
  const [paste, setPaste] = useState<string | null>(null) // the server has no browser: ChatGPT finishes by a pasted address
  const tried = useRef(new Set<AgentId>())
  const forBots = useRef(false)

  const rowOf = (id: AgentId) => data.updates?.rows.find((r) => r.id === id)
  const added = (preset: string) => !!data.acp?.some((x) => x.preset === preset && x.enabled)
  const phase = (id: AgentId): Phase => {
    if (id === 'antigravity') return phaseOf({ installed: rowOf(id)?.installed, signedIn: !!rowOf(id)?.installed && added(id) })
    const st = data[id]
    if (id === 'cursor' || id === 'grok') return phaseOf({ installed: rowOf(id)?.installed, signedIn: st?.state === 'ready' && data[id]?.enabled })
    return phaseOf({ installed: st ? st.state !== 'not_installed' : rowOf(id)?.installed, signedIn: st?.state === 'signed_in' })
  }

  const job = data.updates?.job
  const installing = (id: string) => !!job && !job.done && job.current === id
  const openId = openSetupAgent(queue, (id) => phase(id) !== 'done')
  const found = (['cursor', 'grok'] as const).filter((id) => rowOf(id)?.installed || queue.includes(id))
  const main: AgentId[] = [...FIRST_AGENTS, ...found]
  const others = (data.acp ?? []).filter((x) => x.preset !== 'antigravity')
  const unadded = newlyDetected(data.found ?? [], data.acp ?? [])
  const botsOnClaude = !!data.plan?.enabled && data.plan.state === 'signed_in'
  const botsOnChatGpt = data.chatgpt?.status === 'connected' && data.chatgpt.sharing
  const local = !!data.providers?.some((p) => p.id === 'local' && p.connected)
  const route = botsOnClaude || botsOnChatGpt || !!data.providers?.some((p) => p.connected)
  const count = (['claude', 'codex', 'antigravity', 'cursor', 'grok'] as const).filter((id) => phase(id) === 'done').length + others.filter((x) => x.installed && x.enabled).length
  useEffect(() => { onReady(count || (route ? 1 : 0)) }, [count, route, onReady])

  const say = (id: string, text?: string) => setErrors((e) => ({ ...e, [id]: text }))
  const guard = async (id: string, f: () => Promise<unknown>) => { say(id); try { await f() } catch (e) { say(id, errText(e)) } }

  const setUp = useCallback((ids: readonly AgentId[], now = false) => {
    for (const id of ids) { tried.current.delete(id); if (id === 'claude') forBots.current = true }
    setErrors((e) => ({ ...e, ...Object.fromEntries(ids.map((id) => [id, undefined])) }))
    setQueue((q) => (now && ids[0] ? setupNow(q, ids[0]) : enqueueSetup(q, ids)))
  }, [])

  // A "Set up" button elsewhere opened the page for one agent: start it once that agent has been checked.
  const asked = useRef(agent)
  useEffect(() => {
    const id = asked.current
    if (!id || phase(id) === 'wait') return
    asked.current = undefined
    if (phase(id) !== 'done') setUp([id], true)
  })

  // The server installs one at a time, so the rest of the queue waits here.
  const busy = starting || (!!job && !job.done)
  useEffect(() => {
    const id = nextInstall(queue, phase, tried.current, busy)
    if (!id) return
    tried.current.add(id); setStarting(true); say(id)
    void api.providerUpdateRun(id, 'install').then((updates) => a.put({ updates })).catch(async (e) => {
      // Someone else's job holds the server: follow it, then try again.
      if (/Another install/.test(errText(e))) { tried.current.delete(id); await a.read.updates() }
      else { say(id, errText(e)); await Promise.all([a.read.updates(), a.read.status(id)]) }
    }).finally(() => setStarting(false))
  })

  // A finished agent leaves the queue, which opens the next one; Claude set up from here also becomes the Bots' model.
  useEffect(() => {
    if (queue.some((id) => phase(id) === 'done')) setQueue(queue.filter((id) => phase(id) !== 'done'))
    if (forBots.current && data.claude?.state === 'signed_in' && data.plan && !data.plan.enabled) { forBots.current = false; void guard('claude', a.useClaude) }
  })

  const drop = (id: AgentId) => { tried.current.delete(id); setQueue((q) => q.filter((x) => x !== id)) }
  const cancel = (id: AgentId) => {
    drop(id)
    void guard(id, async () => {
      if (installing(id)) a.put({ updates: await api.providerUpdateCancel() })
      if ((id === 'claude' || id === 'codex') && data.logins[id]?.phase === 'waiting') await a.cancelLogin(id)
    })
  }

  const useChatGpt = () => guard('codex', async () => {
    const res = await api.connectApp('chatgpt', { step: 'start' })
    if (res.step === 'open_url') setPaste(String(res.url))
    else { await a.read.routes(); providersChanged() }
  })
  const add = (preset: string) => guard(preset, async () => {
    const keep = (data.acp ?? []).filter((x) => x.preset !== preset).map((x) => ({ id: x.id, ...(x.preset ? { preset: x.preset } : { command: x.command }), ...(x.displayName ? { name: x.displayName } : {}), ...(x.signIn ? { signIn: x.signIn } : {}), ...(x.project ? { project: x.project } : {}), ...(x.location ? { location: x.location } : {}), ...(x.launchArgs ? { launchArgs: x.launchArgs } : {}), enabled: x.enabled }))
    const r = await acpApi.save([...keep, { preset, enabled: true }])
    a.put({ acp: r.agents })
  })

  const detail = (id: AgentId): ReactNode => {
    const p = phase(id)
    if (installing(id)) return t('Installing…')
    if (p === 'done') {
      if (id === 'claude') return [data.claude?.plan ? t('{v0} plan', { v0: data.claude.plan }) : t('Signed in'), botsOnClaude ? t('Bots use it too') : !route ? t('Bots need a model too') : ''].filter(Boolean).join(' · ')
      if (id === 'codex') return [data.codex?.plan ? t('{v0} plan', { v0: data.codex.plan }) : (data.codex?.method ?? t('Signed in')), botsOnChatGpt ? t('Bots use it too') : !route ? t('Bots need a model too') : ''].filter(Boolean).join(' · ')
      return t('Signed in')
    }
    if (queue.includes(id) && id !== openId) return t('Waiting its turn')
    if ((id === 'cursor' || id === 'grok') && data[id]?.state === 'ready') return t('Signed in, but turned off in Settings, Connections')
    return p === 'wait' ? t('Checking…') : p === 'install' ? t('Not installed') : t('Not signed in')
  }

  const login = (id: SignInId) => {
    const l = data.logins[id]
    const failed = l?.phase === 'failed' ? l.error ?? t('The sign-in did not finish.') : data[id]?.state === 'error' ? data[id]?.hint : undefined
    if (l?.phase !== 'waiting') {
      return (
        <>
          {failed && <p className="setup-bad" role="alert">{failed}</p>}
          <div className="setup-actions">
            <Button size="sm" variant="primary" aria-label={t('Open {v0} sign-in', { v0: AGENT_LABEL[id] })} onClick={() => void guard(id, () => a.startLogin(id))}>{failed ? t('Try again') : t('Open')}</Button>
            <Button size="sm" variant="ghost" onClick={() => cancel(id)}>{t('Cancel')}</Button>
          </div>
        </>
      )
    }
    return (
      <>
        {l.code && <p>{t('Enter this code on the sign-in page:')} <Cmd text={l.code} /></p>}
        <div className="setup-actions" role="status">
          {l.url ? <ExtLink href={l.url}>{t('Open the sign-in page')}</ExtLink> : <><Spinner /> <span>{t('Waiting for your browser')}</span></>}
          <Button size="sm" variant="ghost" onClick={() => cancel(id)}>{t('Cancel')}</Button>
        </div>
      </>
    )
  }

  const stepBody = (id: AgentId, kind: StepKind): ReactNode => {
    if (kind === 'install') {
      const result = tried.current.has(id) && job?.done ? job.results[id] : undefined
      const failed = errors[id] ?? (result && !result.ok ? result.error ?? t('The install failed.') : result?.ok ? t('The installer finished, but Tabs cannot find it yet.') : undefined)
      const log = job?.ids.includes(id) && (tried.current.has(id) || installing(id)) ? job.log.slice(-8).join('\n') : ''
      return (
        <>
          {failed ? <p className="setup-bad" role="alert">{failed}</p> : <p role="status">{installing(id) || tried.current.has(id) ? t('Installing with the vendor’s own installer…') : t('Waiting for the other install to finish.')}</p>}
          {log && <pre className="set-log" aria-label={t('Install log')}>{log}</pre>}
          {rowOf(id)?.installCommand && <details><summary>{t('Show command')}</summary><Cmd text={rowOf(id)!.installCommand} /></details>}
          <div className="setup-actions">
            {failed && <Button size="sm" variant="primary" onClick={() => { void a.read.status(id); setUp([id], true) }}>{t('Try again')}</Button>}
            <Button size="sm" variant="ghost" onClick={() => cancel(id)}>{t('Cancel')}</Button>
          </div>
        </>
      )
    }
    if (kind === 'paste') return <PasteCode url={data.logins.claude?.url} onSend={(code) => guard(id, () => a.sendCode(code))} onCancel={() => cancel(id)} />
    const command = TERMINAL_SIGN_IN[id]
    if (!command) return login(id as SignInId)
    return (
      <>
        <p>{t('Run this in a terminal on this computer and sign in:')} <Cmd text={command} /></p>
        <div className="setup-actions">
          {id === 'antigravity'
            ? <Button size="sm" variant="primary" onClick={() => void add(id)}>{t('I signed in, add Antigravity')}</Button>
            : data[id as 'cursor' | 'grok']?.state === 'ready'
              ? <Button size="sm" variant="primary" onClick={onSettings}>{t('Turn on in Settings')}</Button>
              : <Button size="sm" variant="primary" onClick={() => void guard(id, () => a.read.status(id))}>{t('Check again')}</Button>}
          <Button size="sm" variant="ghost" onClick={() => cancel(id)}>{t('Cancel')}</Button>
        </div>
      </>
    )
  }

  // Until one agent is ready, the first in the list is the thing to do; then Start is.
  const lead = !count && !route && !queue.length && main.every((id) => phase(id) !== 'wait') ? main[0] : undefined
  const TITLE: Record<StepKind, string> = { install: t('Install'), signIn: t('Sign in'), paste: t('Paste the code') }
  const agentRow = (id: AgentId) => {
    const p = phase(id), open = openId === id
    const { steps, current } = agentSteps(p, id === 'claude' && data.logins.claude?.phase === 'waiting' && !!data.logins.claude.needsCode)
    const forBot = p === 'done' && ((id === 'claude' && data.plan && !botsOnClaude) || (id === 'codex' && data.chatgpt && !botsOnChatGpt))
    return (
      <li key={id} className="setup-item" data-agent={id}>
        <Line title={AGENT_LABEL[id]} detail={detail(id)}>
          {forBot && <Button size="sm" variant={route ? 'ghost' : 'primary'} aria-label={t('Use {v0} for Bots', { v0: AGENT_LABEL[id] })} onClick={() => void (id === 'claude' ? guard(id, a.useClaude) : useChatGpt())}>{t('Use for Bots')}</Button>}
          {p === 'done' ? <Ready /> : !open && p !== 'wait' && <Button size="sm" variant={id === lead ? 'primary' : 'secondary'} aria-label={t('Set up {v0}', { v0: AGENT_LABEL[id] })} disabled={queue.includes(id) && installing(id)} onClick={() => setUp([id], true)}>{t('Set up')}</Button>}
        </Line>
        {errors[id] && !(open && p === 'install') && <p className="setup-bad setup-inset" role="alert">{errors[id]}</p>}
        {open && p !== 'wait' && (
          <ol className="setup-steps" aria-label={t('{v0} setup', { v0: AGENT_LABEL[id] })}>
            {steps.map((kind, i) => (
              <li key={kind} className={i < current ? 'done' : i === current ? 'now' : 'later'} aria-current={i === current ? 'step' : undefined}>
                <span className="setup-num" aria-hidden="true">{i < current ? <Icon name="check" size={12} /> : i + 1}</span>
                <div className="setup-step">
                  <b>{TITLE[kind]}</b>
                  {i === current && stepBody(id, kind)}
                </div>
              </li>
            ))}
          </ol>
        )}
        {id === 'codex' && paste && !botsOnChatGpt && <div className="setup-inset"><ChatGptPaste url={paste} onDone={() => { setPaste(null); void a.read.routes().then(providersChanged) }} onCancel={() => setPaste(null)} /></div>}
        {id === 'antigravity' && rowOf(id)?.owner === 'managed' && <div className="setup-inset"><Button size="sm" variant="ghost" onClick={() => void guard(id, async () => { await api.removeAgyRuntime(); await a.read.updates() })}>{t('Remove downloaded runtime')}</Button></div>}
      </li>
    )
  }

  const notReady = main.filter((id) => phase(id) === 'install' || phase(id) === 'signIn')
  return (
    <section className="setup-agents" aria-label={t('Agents')}>
      <div className="setup-sec-head">
        <h2>{t('Agents')}</h2>
        {notReady.length > 1 && <Button size="sm" disabled={notReady.every((id) => queue.includes(id))} onClick={() => setUp(notReady)}>{t('Set up all')}</Button>}
      </div>
      <ul className="setup-list">
        {main.map(agentRow)}
        {others.map((x) => <li key={x.id} className="setup-item" data-agent={x.preset ?? x.id}><Line title={x.name} detail={x.installed && x.enabled ? t('Added') : x.installed ? t('Turned off in Settings') : t('Not found on this computer')}>{x.installed && x.enabled && <Ready />}</Line></li>)}
        {unadded.map((x) => (
          <li key={x.id} className="setup-item" data-agent={x.id}>
            <Line title={x.name} detail={t('Found on this computer')}><Button size="sm" aria-label={t('Add {v0}', { v0: x.name })} onClick={() => void add(x.id)}>{t('Add')}</Button></Line>
            {errors[x.id] && <p className="setup-bad setup-inset" role="alert">{errors[x.id]}</p>}
          </li>
        ))}
        <li className="setup-item">
          <Line title={t('Add more agents')} detail={t('Cursor, Grok, a local model or an API key')}>
            <Button size="sm" variant={more ? 'ghost' : 'secondary'} aria-expanded={more} aria-label={more ? t('Close more agents') : t('Show more agents')} onClick={() => setMore(!more)}>{more ? t('Close') : t('Show')}</Button>
          </Line>
        </li>
        {more && (['cursor', 'grok'] as const).filter((id) => !found.includes(id)).map(agentRow)}
        {more && (
          <>
            <li className="setup-item" data-agent="local">
              <Line title={t('Local model')} detail={local ? t('Connected') : t('Start Ollama or LM Studio, then check again')}>
                {local ? <Ready /> : <><Button size="sm" variant="ghost" onClick={onSettings}>{t('Settings')}</Button><Button size="sm" onClick={() => void a.read.routes().then(providersChanged)}>{t('Check again')}</Button></>}
              </Line>
            </li>
            <li className="setup-item" data-agent="key">
              <Line title={t('API key')} detail={t('Added in Settings, Models')}><Button size="sm" onClick={onSettings}>{t('Add key')}</Button></Line>
            </li>
          </>
        )}
      </ul>
      <AddToPath />
    </section>
  )
}

function PasteCode({ url, onSend, onCancel }: { url?: string; onSend(code: string): void; onCancel(): void }) {
  const [code, setCode] = useState('')
  return (
    <>
      {url && <p><ExtLink href={url}>{t('Open the sign-in page')}</ExtLink></p>}
      <form className="setup-actions" onSubmit={(e) => { e.preventDefault(); if (code.trim()) { onSend(code.trim()); setCode('') } }}>
        <input type="text" autoComplete="off" autoFocus aria-label={t('Sign-in code')} maxLength={2000} value={code} onChange={(e) => setCode(e.target.value)} />
        <Button type="submit" size="sm" variant="primary" disabled={!code.trim()}>{t('Finish')}</Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>{t('Cancel')}</Button>
      </form>
    </>
  )
}

/** The `tabs` command, only while it is missing or not on PATH (the same desktop calls as Settings, About). */
function AddToPath() {
  const cli = window.desktop?.cliCommand
  const [st, setSt] = useState<CliCommandStatus | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const load = useCallback(() => { void cli?.status().then(setSt).catch(() => {}) }, [cli])
  useEffect(load, [load])
  if (!cli || !st?.available || st.foreign || (st.installed && st.onPath && !msg)) return null
  const run = async (f: () => Promise<{ ok: boolean; error?: string }>, done: string) => { const r = await f().catch((e) => ({ ok: false, error: errText(e) })); setMsg(r.ok ? done : r.error ?? t('Failed')); load() }
  return (
    <div className="setup-path">
      <span role="status">{msg ?? (st.installed ? t('The tabs command is not on your PATH.') : t('Start sessions from a terminal with the tabs command.'))}</span>
      {!st.installed && <Button size="sm" variant="ghost" onClick={() => void run(cli.install, t('Installed.'))}>{t('Install')}</Button>}
      {st.installed && !st.onPath && <Button size="sm" variant="ghost" onClick={() => void run(cli.addToPath, t('Added. Open a new terminal.'))}>{t('Add to PATH')}</Button>}
    </div>
  )
}
