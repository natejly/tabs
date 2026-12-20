import { DEFAULT_PROFILE_ID, type ProfileEngine, type ProfileLogin, type ProfileStatus } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { errText } from '../../api'
import { profilesApi } from '../../plugins/claude-code/api'
import { Banner, Button, Dialog } from '../../ui'
import { ExtLink } from '../ExtLink'

import { AGENTS, stepOf, type Row } from './codingAgentsLogic'
import { CodingAgentsMore } from './CodingAgentsMore'

/** First-run setup for the coding agents (T3 Welcome > Agents): numbered Install, Sign in and Paste the code steps per agent, and Set up all. Install shows the vendor's own command to run in a terminal (the server never runs an installer). Sign-in is the CLI's own flow (profile-login). Unverified without real accounts. */
export function CodingAgents({ onClose }: { onClose(): void }) {
  const [rows, setRows] = useState<Partial<Record<ProfileEngine, Row>>>({})
  const [open, setOpen] = useState<ProfileEngine | null>(null)
  const [code, setCode] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const refresh = useCallback(async (engine: ProfileEngine) => {
    const [status, login] = await Promise.all([profilesApi.status(engine, DEFAULT_PROFILE_ID).catch(() => undefined), profilesApi.login(engine, DEFAULT_PROFILE_ID).catch(() => undefined)])
    setRows((r) => ({ ...r, [engine]: { status, login } }))
    return { status, login }
  }, [])
  useEffect(() => { AGENTS.forEach((a) => void refresh(a.engine)) }, [refresh])
  // While one agent waits on its sign-in, poll until it is ready.
  useEffect(() => {
    if (!open || rows[open]?.login?.phase !== 'waiting') return
    const t = setInterval(() => void refresh(open), 2000)
    return () => clearInterval(t)
  }, [open, rows, refresh])
  const guard = async (f: () => Promise<unknown>) => { setErr(null); try { await f() } catch (e) { setErr(errText(e)) } }
  const signIn = (engine: ProfileEngine) => guard(async () => { const login = await profilesApi.startLogin(engine, DEFAULT_PROFILE_ID); setRows((r) => ({ ...r, [engine]: { ...r[engine], login } })) })
  const setupAll = () => guard(async () => { // opens the first agent that is not ready; the others follow as each becomes ready
    const next = AGENTS.find((a) => stepOf(rows[a.engine] ?? {}) < 4)
    if (!next) return
    setOpen(next.engine)
    if (stepOf(rows[next.engine] ?? {}) === 2) await signIn(next.engine)
  })
  const allReady = AGENTS.every((a) => stepOf(rows[a.engine] ?? {}) === 4)
  return (
    <Dialog title="Coding agents" size="md" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" disabled={allReady} onClick={() => void setupAll()}>Set up all</Button></>}>
      <p className="ncs-note">Only one ready agent is needed. Unverified without real accounts.</p>
      {AGENTS.map((a) => {
        const row = rows[a.engine] ?? {}, step = stepOf(row), on = open === a.engine
        return (
          <section key={a.engine} className="stack gap-2" aria-label={a.label}>
            <div className="row gap"><b className="grow">{a.label}</b>{step === 4 ? <span>Ready{row.status?.plan ? `, ${row.status.plan}` : ''}</span> : <Button size="sm" onClick={() => setOpen(on ? null : a.engine)}>{on ? 'Hide' : 'Set up'}</Button>}</div>
            {on && step < 4 && (
              <ol className="stack gap-2">
                <li>{step > 1 ? 'Installed.' : <>Install: run this in a terminal, then check again. <code className="mono">{a.install}</code> <Button size="sm" onClick={() => void navigator.clipboard.writeText(a.install)}>Copy command</Button> <Button size="sm" onClick={() => void refresh(a.engine)}>Check again</Button></>}</li>
                {step >= 2 && (
                  <li>Sign in: {row.login?.phase === 'waiting' && row.login.url
                    ? <><ExtLink href={row.login.url}>Open the sign-in page</ExtLink>{row.login.code && <> and enter <code className="mono">{row.login.code}</code></>}</>
                    : <Button size="sm" onClick={() => void signIn(a.engine)}>Start sign-in</Button>}
                    {row.login?.phase === 'waiting' && <> <Button size="sm" variant="ghost" onClick={() => void guard(async () => { await profilesApi.cancelLogin(a.engine, DEFAULT_PROFILE_ID); await refresh(a.engine) })}>Cancel</Button></>}
                  </li>
                )}
                {step === 3 && (
                  <li>Paste the code: <input aria-label={`${a.label} sign-in code`} value={code} maxLength={500} onChange={(e) => setCode(e.target.value)} /> <Button size="sm" variant="primary" disabled={!code.trim()} onClick={() => void guard(async () => { await profilesApi.sendCode(a.engine, DEFAULT_PROFILE_ID, code.trim()); setCode(''); await refresh(a.engine) })}>Finish</Button></li>
                )}
              </ol>
            )}
          </section>
        )
      })}
      <CodingAgentsMore />
      {err && <Banner kind="error">{err}</Banner>}
    </Dialog>
  )
}
