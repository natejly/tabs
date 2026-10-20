import {
  AUTO_REVIEW_LIMITS, DEFAULT_MODEL, MODES, REVIEWER_MODEL, SURFACES, SURFACE_TITLES,
  type Effort, type Mode, type PermissionLevel, type Settings as SettingsT, type Surface,
} from '@grokbot/protocol'
import { useEffect, useState } from 'react'
import { errText } from '../api'
import { useApp } from '../context'
import { formatRelative, formatUsd } from '../lib/format'
import { validateNewRule } from '../lib/rules'
import { Banner, EmptyState, Field, Switch, useNow } from '../ui'

type TabId = 'general' | 'safety' | 'review' | 'computers'
const TABS: { id: TabId; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'safety', label: 'Safety' },
  { id: 'review', label: 'Auto-review' },
  { id: 'computers', label: 'Computers' },
]

const MODE_LABEL: Record<Mode, string> = {
  'auto-review': 'Auto-review',
  'always-allow': 'Always allow',
  'needs-approval': 'Needs approval',
  blocked: 'Blocked',
}
const MODE_HELP: Record<Mode, string> = {
  'auto-review': 'A reviewer checks each action and asks you only when unsure.',
  'always-allow': 'Runs without asking.',
  'needs-approval': 'Always asks you first.',
  blocked: 'Never allowed.',
}
const LOCAL_LABEL: Record<PermissionLevel, string> = { ask: 'Ask every time', always: 'Always allow', never: 'Never' }
const LOCAL_HELP: Record<PermissionLevel, string> = {
  ask: 'Each command or file access on this Mac needs your approval in chat.',
  always: 'Bots may act on this Mac without asking.',
  never: 'Every tool that touches this Mac is refused.',
}

export function Settings() {
  const { settings, patchSettings } = useApp()
  const [tab, setTab] = useState<TabId>('general')
  const [err, setErr] = useState<string | null>(null)

  /** Optimistic save (context applies it immediately); on failure show the error and roll back. */
  const save = async (patch: Partial<SettingsT>) => {
    setErr(null)
    const prev = Object.fromEntries(Object.keys(patch).map((k) => [k, settings[k as keyof SettingsT]])) as Partial<SettingsT>
    try { await patchSettings(patch) } catch (e) {
      setErr(errText(e))
      void patchSettings(prev).catch(() => {})
    }
  }

  return (
    <div className="page narrow">
      <div className="page-head"><div><h1 className="page-title">Settings</h1></div></div>
      <div className="tabs" role="tablist" aria-label="Settings sections">
        {TABS.map((t) => (
          <button key={t.id} role="tab" className="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {tab === 'general' && <General save={save} />}
      {tab === 'safety' && <Safety save={save} />}
      {tab === 'review' && <AutoReview save={save} />}
      {tab === 'computers' && <Computers />}
    </div>
  )
}

type Save = (patch: Partial<SettingsT>) => Promise<void>

/** Text input that commits on blur / Enter instead of on every keystroke. */
function CommitInput({ value, onCommit, ...rest }: { value: string; onCommit(v: string): void; list?: string; id?: string }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => { const t = draft.trim(); if (t && t !== value) onCommit(t); else setDraft(value) }
  return <input {...rest} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
}

function General({ save }: { save: Save }) {
  const { settings } = useApp()
  const zones: string[] = (Intl as unknown as { supportedValuesOf?(k: string): string[] }).supportedValuesOf?.('timeZone') ?? []
  return (
    <section className="section">
      <div className="card">
        <Field label="Model" hint="Used by new conversations unless a Bot sets its own.">
          {(id) => (
            <>
              <CommitInput id={id} list="models" value={settings.model} onCommit={(v) => save({ model: v })} />
              <datalist id="models"><option value={DEFAULT_MODEL} /><option value="claude-opus-5-5" /><option value={REVIEWER_MODEL} /></datalist>
            </>
          )}
        </Field>
        <Field label="Effort" hint="Higher effort thinks longer and costs more.">
          {(id) => (
            <select id={id} value={settings.effort} onChange={(e) => save({ effort: e.target.value as Effort })}>
              {(['low', 'medium', 'high'] as Effort[]).map((x) => <option key={x} value={x}>{x[0].toUpperCase() + x.slice(1)}</option>)}
            </select>
          )}
        </Field>
        <Field label="Timezone" hint="Used for schedules, active hours and reminders.">
          {(id) => (
            <>
              <CommitInput id={id} list="zones" value={settings.timezone} onCommit={(v) => save({ timezone: v })} />
              <datalist id="zones">{zones.map((z) => <option key={z} value={z} />)}</datalist>
            </>
          )}
        </Field>
        <Field label="Theme">
          {(id) => (
            <select id={id} value={settings.theme} onChange={(e) => save({ theme: e.target.value as SettingsT['theme'] })}>
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          )}
        </Field>
      </div>
    </section>
  )
}

function Safety({ save }: { save: Save }) {
  const { settings, halted, stopAll, resume } = useApp()
  const [ksErr, setKsErr] = useState<string | null>(null)
  const [ksBusy, setKsBusy] = useState(false)
  const [local, setLocal] = useState<PermissionLevel | null>(null)
  const [localErr, setLocalErr] = useState<string | null>(null)
  const [pendingAlways, setPendingAlways] = useState(false)
  const [confirmed, setConfirmed] = useState(false)

  useEffect(() => { window.desktop.getLocalToolPermission().then(setLocal).catch((e) => setLocalErr(errText(e))) }, [])

  const kill = async (fn: () => Promise<void>) => {
    setKsErr(null); setKsBusy(true)
    try { await fn() } catch (e) { setKsErr(errText(e)) } finally { setKsBusy(false) }
  }
  const applyLocal = (p: PermissionLevel) => {
    setLocalErr(null)
    window.desktop.setLocalToolPermission(p).then(() => { setLocal(p); setPendingAlways(false); setConfirmed(false) }).catch((x) => setLocalErr(errText(x)))
  }
  const warnAlways = pendingAlways || local === 'always'

  return (
    <>
      <section className="section">
        <div className="section-head"><h2 className="section-title">Kill switch</h2></div>
        <div className={`card kill ${halted ? 'halted' : ''}`}>
          <div className="row gap-3">
            <span className={`dot ${halted ? 'bad' : 'ok'}`} aria-hidden="true" />
            <div className="grow">
              <div className="item-title">{halted ? 'Stopped' : 'Running'}</div>
              <div className="hint">
                {halted
                  ? 'All agents are stopped and nothing new will run. Routines stay paused until you resume each one individually.'
                  : 'Stop everything at once: interrupts every run, denies pending approvals and pauses routines and heartbeats.'}
              </div>
            </div>
            {halted
              ? <button className="btn primary" disabled={ksBusy} aria-busy={ksBusy} onClick={() => kill(resume)}>Resume</button>
              : <button className="btn danger" disabled={ksBusy} aria-busy={ksBusy} onClick={() => kill(stopAll)}>Stop all agents</button>}
          </div>
          {ksErr && <div className="error-text" role="alert">{ksErr}</div>}
        </div>
      </section>

      <section className="section">
        <div className="section-head"><h2 className="section-title">Local execution</h2></div>
        <div className="card">
          <Field label="Let Bots run tools on this Mac" hint={local ? LOCAL_HELP[local] : undefined} error={localErr}>
            {(id) => (
              <select
                id={id}
                value={pendingAlways ? 'always' : local ?? 'ask'}
                disabled={local === null}
                onChange={(e) => {
                  const p = e.target.value as PermissionLevel
                  if (p === 'always' && local !== 'always') { setPendingAlways(true); setConfirmed(false) } else { setPendingAlways(false); applyLocal(p) }
                }}
              >
                {(Object.keys(LOCAL_LABEL) as PermissionLevel[]).map((p) => <option key={p} value={p}>{LOCAL_LABEL[p]}</option>)}
              </select>
            )}
          </Field>
          {warnAlways && (
            <div className="danger-panel" role="alert">
              <strong>Always allow lets any Bot run commands on this Mac without asking. Only use it if you fully trust your Bots.</strong>
              {pendingAlways && (
                <>
                  <label className="check"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> I understand the risk</label>
                  <div className="row gap">
                    <button className="btn danger primary sm" disabled={!confirmed} onClick={() => applyLocal('always')}>Always allow</button>
                    <button className="btn sm" onClick={() => { setPendingAlways(false); setConfirmed(false) }}>Cancel</button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </section>

      <section className="section">
        <div className="section-head"><h2 className="section-title">Approval modes</h2></div>
        <div className="card">
          <p className="hint">Anything on your Mac always goes to you for approval unless set to Always allow.</p>
          {SURFACES.map((s: Surface) => {
            const mode = settings.approvalModes[s]
            return (
              <Field key={s} label={SURFACE_TITLES[s]} hint={MODE_HELP[mode]}>
                {(id) => (
                  <select id={id} value={mode} onChange={(e) => save({ approvalModes: { ...settings.approvalModes, [s]: e.target.value as Mode } })}>
                    {MODES.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
                  </select>
                )}
              </Field>
            )
          })}
        </div>
      </section>

      <section className="section">
        <div className="section-head"><h2 className="section-title">Hard limits</h2></div>
        <ul className="list compact limits">
          <li><span className="grow">Daily budget: {formatUsd(settings.budget.dailyUsdPerBot)} per Bot, {formatUsd(settings.budget.dailyUsdTotal)} in total. Bots stop calling the model when reached.</span></li>
          <li><span className="grow">Approvals raised by unattended runs expire after 10 minutes.</span></li>
          <li><span className="grow">Loop detection stops a run that repeats the same action.</span></li>
          <li><span className="grow">Repeated denials stop the run; unattended runs stop after the first denial.</span></li>
        </ul>
        <p className="hint">These are enforced by the server, outside the model. Change the daily budget under Usage.</p>
      </section>
    </>
  )
}

function AutoReview({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <section className="section">
      <div className="card">
        <div className="row gap-3">
          <div className="grow">
            <div className="item-title">Review actions automatically</div>
            <div className="hint">A reviewer checks actions against your rules before asking you. Actions on your Mac are never auto-allowed.</div>
          </div>
          <Switch
            checked={settings.autoReview.isEnabled} label="Review actions automatically"
            onChange={(v) => save({ autoReview: { ...settings.autoReview, isEnabled: v } })}
          />
        </div>
      </div>
      <RuleList
        title="Allow rules" hint="Actions that should go ahead without asking."
        rules={settings.autoReview.allowInstructions}
        onChange={(r) => save({ autoReview: { ...settings.autoReview, allowInstructions: r } })}
      />
      <RuleList
        title="Block rules" hint="Actions that should never run."
        rules={settings.autoReview.blockInstructions}
        onChange={(r) => save({ autoReview: { ...settings.autoReview, blockInstructions: r } })}
      />
    </section>
  )
}

function RuleList({ title, hint, rules, onChange }: { title: string; hint: string; rules: string[]; onChange(r: string[]): void }) {
  const [draft, setDraft] = useState('')
  const problem = draft.trim() ? validateNewRule(rules, draft) : null
  const add = () => {
    if (validateNewRule(rules, draft)) return
    onChange([...rules, draft.trim()])
    setDraft('')
  }
  return (
    <div className="card">
      <div className="row gap"><h3 className="grow">{title}</h3><span className="hint tnum">{rules.length}/{AUTO_REVIEW_LIMITS.maxRules}</span></div>
      <p className="hint">{hint}</p>
      {rules.length > 0 && (
        <ul className="list compact">
          {rules.map((r, i) => (
            <li key={i}>
              <span className="grow pre-wrap">{r}</span>
              <button className="btn sm ghost" aria-label={`Remove rule: ${r.slice(0, 40)}`} onClick={() => onChange(rules.filter((_, j) => j !== i))}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      <textarea
        aria-label={`New ${title.toLowerCase()} rule`}
        rows={2}
        maxLength={AUTO_REVIEW_LIMITS.maxChars + 200}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="Describe in plain language…"
      />
      <div className="row gap">
        <button className="btn sm" disabled={!draft.trim() || problem !== null} onClick={add}>Add rule</button>
        <span className="hint tnum">{draft.length}/{AUTO_REVIEW_LIMITS.maxChars}</span>
        {problem && <span className="error-text" role="alert">{problem}</span>}
      </div>
    </div>
  )
}

function Computers() {
  const { machines } = useApp()
  const now = useNow(30_000)
  return (
    <section className="section">
      {machines.length === 0 ? (
        <EmptyState icon="💻" title="No computers connected" description="Install and sign in to the Boathouse helper on a computer to let your Bots use it." />
      ) : (
        <ul className="list">
          {machines.map((m) => (
            <li key={m.machineId}>
              <span className={`dot ${m.online ? 'ok' : 'idle'}`} role="img" aria-label={m.online ? 'Online' : 'Offline'} title={m.online ? 'Online' : 'Offline'} />
              <div className="grow stack">
                <span className="item-title">{m.label}</span>
                <span className="hint mono truncate">{m.localRoot}</span>
                <span className="hint">{m.online ? 'Online' : 'Offline'} · {m.supervised ? 'Supervised' : 'Standalone'} · last seen {formatRelative(m.lastSeen, now)}</span>
              </div>
              <span className={`badge ${m.localToolPermission === 'always' ? 'warn' : m.localToolPermission === 'never' ? 'bad' : ''}`}>{LOCAL_LABEL[m.localToolPermission]}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
