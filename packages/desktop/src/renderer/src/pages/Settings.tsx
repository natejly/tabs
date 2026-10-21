import {
  AUTO_REVIEW_LIMITS, MODES, SURFACES, SURFACE_TITLES,
  type Effort, type Mode, type PermissionLevel, type ProviderInfo, type Settings as SettingsT, type Surface,
} from '@grokbot/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { formatRelative, formatUsd } from '../lib/format'
import { validateNewRule } from '../lib/rules'
import { ModelSelect, modelLine, useProviders } from '../components/ModelSelect'
import { Banner, EmptyState, Field, Switch, useNow } from '../ui'
import { Activity } from './Activity'
import { Usage } from './Usage'

const MODE_LABEL: Record<Mode, string> = {
  'auto-review': 'Auto-review',
  'always-allow': 'Always allow',
  'needs-approval': 'Needs approval',
  blocked: 'Blocked',
}
const LOCAL_LABEL: Record<PermissionLevel, string> = { ask: 'Ask every time', always: 'Always allow', never: 'Never' }

type Save = (patch: Partial<SettingsT>) => Promise<void>

function Sec({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="sec" aria-label={title}>
      <h2 className="sec-title">{title}</h2>
      {children}
    </section>
  )
}

export function Settings() {
  const { settings, patchSettings, showAvatars, setShowAvatars, advancedMode, setAdvancedMode, anchor, setAnchor } = useApp()
  const [err, setErr] = useState<string | null>(null)
  const providers = useProviders()

  // Deep link (e.g. navigate('usage')): scroll to the section once.
  useEffect(() => {
    if (!anchor) return
    document.getElementById(anchor)?.scrollIntoView()
    setAnchor(null)
  }, [anchor, setAnchor])

  /** Optimistic save (context applies it immediately); on failure show the error and roll back. */
  const save: Save = async (patch) => {
    setErr(null)
    const prev = Object.fromEntries(Object.keys(patch).map((k) => [k, settings[k as keyof SettingsT]])) as Partial<SettingsT>
    try { await patchSettings(patch) } catch (e) {
      setErr(errText(e))
      void patchSettings(prev).catch(() => {})
    }
  }

  return (
    <div className="page">
      <div className="page-head"><div><h1 className="page-title">Settings</h1></div></div>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <Sec id="general" title="General">
        <Field label="Theme">
          {(id) => (
            <select id={id} value={settings.theme} onChange={(e) => save({ theme: e.target.value as SettingsT['theme'] })}>
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          )}
        </Field>
        <LocalSwitch label="Show avatars" checked={showAvatars} set={setShowAvatars} />
        <TimezoneSection save={save} />
        <LocalSwitch label="Advanced mode" hint="Show tasks, routines, models and approval controls" checked={advancedMode} set={setAdvancedMode} />
      </Sec>
      <Usage />
      <Activity />
      <Sec id="server" title="Server">
        <ServerSection />
        <LocalExecution />
        <KillSwitch />
      </Sec>
      {advancedMode && (
        <>
          <Sec id="model" title="Model">
            <ModelRows save={save} providers={providers} />
          </Sec>
          <Sec id="providers" title="Providers"><ProvidersSection providers={providers} /></Sec>
          <Sec id="effort" title="Effort"><EffortSection save={save} /></Sec>
          <Sec id="approvals" title="Approvals & review"><ApprovalSection save={save} /><AutoReview save={save} /></Sec>
          <Sec id="limits" title="Limits"><LimitsSection /></Sec>
          <Sec id="computers" title="Computers"><Computers /></Sec>
        </>
      )}
    </div>
  )
}

/** Global model and reviewer model: dropdowns grouped by connected provider (plain inputs if the server can't list models). */
function ModelRows({ save, providers }: { save: Save; providers: ReturnType<typeof useProviders> }) {
  const { settings } = useApp()
  const { list } = providers
  const row = (label: string, hint: string, key: 'model' | 'reviewerModel') => (
    <Field label={label}>
      {(id) => (
        <>
          {list
            ? <ModelSelect id={id} list={list} value={settings[key]} onChange={(v) => save({ [key]: v })} />
            : <CommitInput id={id} value={settings[key]} onCommit={(v) => save({ [key]: v })} />}
          <span className="hint">{hint}{list ? ` ${modelLine(list, settings[key])}` : ''}</span>
        </>
      )}
    </Field>
  )
  return (
    <>
      {row('Model', 'Choose which AI model Boathouse thinks with.', 'model')}
      {row('Reviewer model', 'Checks risky actions before they run. If its provider has no key, those actions wait for you.', 'reviewerModel')}
    </>
  )
}

/** One row per provider: key field (masked once saved), status, Remove. The key goes to the server and is never shown again. */
function ProvidersSection({ providers }: { providers: ReturnType<typeof useProviders> }) {
  const { list, reload } = providers
  if (!list) return <div className="hint">Providers aren't available from this server yet.</div>
  return <>{list.map((p) => <ProviderRow key={p.id} p={p} reload={reload} />)}</>
}

function ProviderRow({ p, reload }: { p: ProviderInfo; reload(): Promise<unknown> }) {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await fn(); setKey(''); await reload() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const status = p.connected ? `✓ Connected · ${p.models.length} models` : p.error ? '✗ Not working' : 'Not connected'
  return (
    <div className="field">
      <div className="row gap-3">
        <span className="grow item-title">{p.name}</span>
        <span className={`badge ${p.connected ? '' : p.error ? 'bad' : ''}`} role="status">{status}</span>
      </div>
      {p.error && <div className="error-text" role="alert">{p.error}</div>}
      <div className="row gap-3">
        <input
          aria-label={`${p.name} API key`} type="password" autoComplete="off" className="grow"
          placeholder={p.last4 ? `•••• ${p.last4}${p.source === 'env' ? ' (from server .env)' : ''}` : 'Paste API key'}
          value={key} onChange={(e) => setKey(e.target.value)}
        />
        <button className="btn sm primary" disabled={busy || key.trim().length < 8} aria-busy={busy} onClick={() => run(() => api.setProviderKey(p.id, key.trim()))}>Save</button>
        {p.source === 'settings' && <button className="btn sm ghost" disabled={busy} onClick={() => run(() => api.removeProvider(p.id))}>Remove</button>}
      </div>
      {err && <div className="error-text" role="alert">{err}</div>}
    </div>
  )
}

/** Text input that commits on blur / Enter instead of on every keystroke. */
function CommitInput({ value, onCommit, ...rest }: { value: string; onCommit(v: string): void; list?: string; id?: string; 'aria-label'?: string }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => { const t = draft.trim(); if (t && t !== value) onCommit(t); else setDraft(value) }
  return <input {...rest} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
}

function EffortSection({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <select aria-label="Effort" value={settings.effort} onChange={(e) => save({ effort: e.target.value as Effort })}>
      {(['low', 'medium', 'high'] as Effort[]).map((x) => <option key={x} value={x}>{x[0].toUpperCase() + x.slice(1)}</option>)}
    </select>
  )
}

function TimezoneSection({ save }: { save: Save }) {
  const { settings } = useApp()
  const zones: string[] = (Intl as unknown as { supportedValuesOf?(k: string): string[] }).supportedValuesOf?.('timeZone') ?? []
  return (
    <Field label="Timezone">
      {(id) => (
        <>
          <CommitInput id={id} list="zones" value={settings.timezone} onCommit={(v) => save({ timezone: v })} />
          <datalist id="zones">{zones.map((z) => <option key={z} value={z} />)}</datalist>
        </>
      )}
    </Field>
  )
}

/** Desktop-local on/off preference; shows the error if the main process rejects it. */
function LocalSwitch({ label, hint, checked, set }: { label: string; hint?: string; checked: boolean; set(v: boolean): Promise<void> }) {
  const [err, setErr] = useState<string | null>(null)
  return (
    <div className="field">
      <div className="row gap-3">
        <div className="grow stack">
          <span className="item-title">{label}</span>
          {hint && <span className="hint">{hint}</span>}
        </div>
        <Switch checked={checked} label={label} onChange={(v) => { setErr(null); set(v).catch((e) => setErr(errText(e))) }} />
      </div>
      {err && <div className="error-text" role="alert">{err}</div>}
    </div>
  )
}

function ServerSection() {
  const [remote, setRemote] = useState(false)
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    window.desktop.getRemoteServer().then((r) => { if (r) { setRemote(true); setUrl(r.url); setToken(r.token) } }).catch((e) => setMsg({ kind: 'error', text: errText(e) }))
  }, [])
  const run = async (fn: () => Promise<{ kind: 'ok' | 'error'; text: string }>) => {
    setBusy(true); setMsg(null)
    try { setMsg(await fn()) } catch (e) { setMsg({ kind: 'error', text: errText(e) }) } finally { setBusy(false) }
  }
  const test = () => run(async () => {
    const r = await window.desktop.testRemoteServer({ url, token })
    return r.ok ? { kind: 'ok', text: 'Connection OK' + (r.warning ? ` (warning: ${r.warning})` : '') } : { kind: 'error', text: r.error ?? 'Failed' }
  })
  const save = () => run(async () => {
    await window.desktop.setRemoteServer(remote ? { url, token } : null)
    const warning = remote && /^http:\/\//i.test(url.trim()) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(url.trim()) ? ' Warning: plain http to a non-local host is not encrypted.' : ''
    return { kind: 'ok', text: 'Saved. Restart Boathouse to switch servers.' + warning }
  })
  return (
    <div className="field">
      <span className="item-title">Server</span>
      <label className="row gap-3"><input type="radio" name="server" checked={!remote} onChange={() => setRemote(false)} /> Local (this computer)</label>
      <label className="row gap-3"><input type="radio" name="server" checked={remote} onChange={() => setRemote(true)} /> Remote</label>
      {remote && (
        <>
          <input aria-label="Server URL" placeholder="https://host.tailnet.ts.net" value={url} onChange={(e) => setUrl(e.target.value)} />
          <input aria-label="Server token" type="password" placeholder="Owner token (server.json on the host)" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
        </>
      )}
      <div className="row gap-3">
        {remote && <button className="btn" disabled={busy || !url || !token} onClick={test}>Test connection</button>}
        <button className="btn primary" disabled={busy || (remote && (!url || !token))} onClick={save}>Save</button>
      </div>
      {msg && <div className={msg.kind === 'error' ? 'error-text' : undefined} role={msg.kind === 'error' ? 'alert' : 'status'}>{msg.text}</div>}
    </div>
  )
}

function KillSwitch() {
  const { halted, stopAll, resume } = useApp()
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const kill = async (fn: () => Promise<void>) => {
    setErr(null); setBusy(true)
    try { await fn() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <div className="field">
      <div className="row gap-3">
        <span className={`dot ${halted ? 'bad' : 'ok'}`} aria-hidden="true" />
        <span className="grow item-title">{halted ? 'Stopped' : 'Running'}</span>
        {halted
          ? <button className="btn primary" disabled={busy} aria-busy={busy} onClick={() => kill(resume)}>Resume</button>
          : <button className="btn danger" disabled={busy} aria-busy={busy} onClick={() => kill(stopAll)}>Stop all</button>}
      </div>
      {err && <div className="error-text" role="alert">{err}</div>}
    </div>
  )
}

function LocalExecution() {
  const [local, setLocal] = useState<PermissionLevel | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [pendingAlways, setPendingAlways] = useState(false)
  const [confirmed, setConfirmed] = useState(false)

  useEffect(() => { window.desktop.getLocalToolPermission().then(setLocal).catch((e) => setErr(errText(e))) }, [])

  const applyLocal = (p: PermissionLevel) => {
    setErr(null)
    window.desktop.setLocalToolPermission(p).then(() => { setLocal(p); setPendingAlways(false); setConfirmed(false) }).catch((x) => setErr(errText(x)))
  }
  return (
    <>
      <Field label="Local execution" error={err}>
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
      {(pendingAlways || local === 'always') && (
        <div className="danger-panel" role="alert">
          <strong>Bots can run commands on this Mac without asking.</strong>
          {pendingAlways && (
            <>
              <label className="check"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> I understand</label>
              <div className="row gap">
                <button className="btn danger primary sm" disabled={!confirmed} onClick={() => applyLocal('always')}>Always allow</button>
                <button className="btn sm" onClick={() => { setPendingAlways(false); setConfirmed(false) }}>Cancel</button>
              </div>
            </>
          )}
        </div>
      )}
    </>
  )
}

function ApprovalSection({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
      {SURFACES.map((s: Surface) => (
        <Field key={s} label={SURFACE_TITLES[s]}>
          {(id) => (
            <select id={id} value={settings.approvalModes[s]} onChange={(e) => save({ approvalModes: { ...settings.approvalModes, [s]: e.target.value as Mode } })}>
              {MODES.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
            </select>
          )}
        </Field>
      ))}
    </>
  )
}

function LimitsSection() {
  const { settings } = useApp()
  return (
    <ul className="plain">
      <li>Daily budget: {formatUsd(settings.budget.dailyUsdPerBot)} per Bot, {formatUsd(settings.budget.dailyUsdTotal)} total</li>
      <li>Unattended approvals expire after 10 minutes</li>
      <li>Repeated actions and denials stop the run</li>
    </ul>
  )
}

function AutoReview({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
      <div className="row gap-3">
        <span className="grow">Review actions automatically</span>
        <Switch
          checked={settings.autoReview.isEnabled} label="Review actions automatically"
          onChange={(v) => save({ autoReview: { ...settings.autoReview, isEnabled: v } })}
        />
      </div>
      <RuleList
        title="Allow rules"
        rules={settings.autoReview.allowInstructions}
        onChange={(r) => save({ autoReview: { ...settings.autoReview, allowInstructions: r } })}
      />
      <RuleList
        title="Block rules"
        rules={settings.autoReview.blockInstructions}
        onChange={(r) => save({ autoReview: { ...settings.autoReview, blockInstructions: r } })}
      />
    </>
  )
}

function RuleList({ title, rules, onChange }: { title: string; rules: string[]; onChange(r: string[]): void }) {
  const [draft, setDraft] = useState('')
  const problem = draft.trim() ? validateNewRule(rules, draft) : null
  const add = () => {
    if (validateNewRule(rules, draft)) return
    onChange([...rules, draft.trim()])
    setDraft('')
  }
  return (
    <div className="stack gap">
      <div className="row gap"><span className="grow item-title">{title}</span><span className="hint tnum">{rules.length}/{AUTO_REVIEW_LIMITS.maxRules}</span></div>
      {rules.length > 0 && (
        <ul className="plain">
          {rules.map((r, i) => (
            <li key={i} className="row gap">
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
        placeholder="Add a rule…"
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
  if (machines.length === 0) return <EmptyState title="No computers" />
  return (
    <ul className="plain">
      {machines.map((m) => (
        <li key={m.machineId} className="row gap-3">
          <span className={`dot ${m.online ? 'ok' : 'idle'}`} role="img" aria-label={m.online ? 'Online' : 'Offline'} title={m.online ? 'Online' : 'Offline'} />
          <div className="grow stack">
            <span className="item-title">{m.label}</span>
            <span className="hint">{m.online ? 'Online' : `Last seen ${formatRelative(m.lastSeen, now)}`} · {m.supervised ? 'Supervised' : 'Standalone'}</span>
          </div>
          <span className={`badge ${m.localToolPermission === 'always' ? 'warn' : m.localToolPermission === 'never' ? 'bad' : ''}`}>{LOCAL_LABEL[m.localToolPermission]}</span>
        </li>
      ))}
    </ul>
  )
}
