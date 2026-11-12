import type { AppRow } from '@boathouse/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import { errText, req } from '../../api'
import { useApp } from '../../context'
import { ErrorBanner, Sec as CSec } from '../../pages/common'
import { Field, Switch } from '../../ui'

interface Config {
  agentId: string | null
  meetings: { enabled: boolean; leadMinutes: number; notify: boolean; related: boolean }
}
const LEADS = [5, 10, 15, 30]

function Toggle({ title, checked, onChange }: { title: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <div className="row gap-3">
      <span className="grow item-title">{title}</span>
      <Switch checked={checked} label={title} onChange={onChange} />
    </div>
  )
}

function Preview() {
  const [text, setText] = useState<string | null | undefined>(undefined) // undefined = not previewed yet, null = previewed, nothing to show
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const run = async () => {
    setBusy(true); setErr(null)
    try { setText((await req<{ text: string | null }>('POST', '/api/briefings/preview', {})).text) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <div className="stack">
      <span className="row"><button className="btn sm" disabled={busy} aria-busy={busy} onClick={run}>Preview</button></span>
      {err && <span className="error-text" role="alert">{err}</span>}
      {text !== undefined && (text?.trim() ? <div className="card pre-wrap">{text}</div> : <p className="hint">Nothing to show right now.</p>)}
    </div>
  )
}

const Sec = ({ title, off, children, setting }: { title: string; off?: boolean; children: ReactNode; setting?: string }) => (
  <CSec title={title} setting={setting}>
    {off && <p className="hint">Off. Nothing is sent until you turn this on.</p>}
    {children}
  </CSec>
)

/** Needs no plugin row: Briefings is hidden from the Apps list (no card, so no row to hand it), and Notifications mounts it directly. */
export function BriefingsView({ setting }: { setting?: string; plugin?: AppRow; onChanged?(): void }) {
  const { agents } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot')
  const [cfg, setCfg] = useState<Config | null>(null)
  const [err, setErr] = useState<unknown>(null)
  useEffect(() => { req<Config>('GET', '/api/briefings/config').then(setCfg).catch(setErr) }, [])
  if (!cfg) return <ErrorBanner error={err} onDismiss={() => setErr(null)} />
  const save = async (next: Config) => {
    const prev = cfg
    setCfg(next); setErr(null)
    try { setCfg(await req<Config>('PUT', '/api/briefings/config', next)) } catch (e) { setCfg(prev); setErr(e) }
  }
  const t = cfg.meetings
  const setT = (p: Partial<Config['meetings']>) => save({ ...cfg, meetings: { ...t, ...p } })
  const bot = cfg.agentId ?? bots.find((a) => a.isMain)?.id ?? ''
  return (
    <>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <Sec title="Daily brief and meeting cards" setting={setting}>
        <p className="hint">The daily brief is a routine on your main Bot: run, pause or delete it in its Routines list, or ask the Bot to change its time or what it covers.</p>
        <Field label="Post meeting cards in">{(id) => (
          <select id={id} value={bot} onChange={(e) => save({ ...cfg, agentId: bots.find((a) => a.id === e.target.value)?.isMain ? null : e.target.value })}>
            {bots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        )}</Field>
      </Sec>
      <Sec title="Before meetings" off={!t.enabled}>
        <Toggle title="Send a card before meetings" checked={t.enabled} onChange={(v) => setT({ enabled: v })} />
        {t.enabled && (
          <>
            <Field label="Lead time">{(id) => (
              <select id={id} value={t.leadMinutes} onChange={(e) => setT({ leadMinutes: Number(e.target.value) })}>
                {(LEADS.includes(t.leadMinutes) ? LEADS : [t.leadMinutes, ...LEADS]).map((x) => <option key={x} value={x}>{x} minutes before</option>)}
              </select>
            )}</Field>
            <Toggle title="Show related notes" checked={t.related} onChange={(v) => setT({ related: v })} />
            <Toggle title="Also buzz my phone" checked={t.notify} onChange={(v) => setT({ notify: v })} />
          </>
        )}
        <Preview />
      </Sec>
    </>
  )
}
