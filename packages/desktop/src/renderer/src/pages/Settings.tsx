import {
  AUTO_REVIEW_LIMITS, DEFAULT_MODEL, MODES, REVIEWER_MODEL, SURFACES, SURFACE_TITLES,
  type Effort, type Mode, type PermissionLevel, type Settings as SettingsT, type Surface,
} from '@grokbot/protocol'
import { useEffect, useState } from 'react'
import { errText } from '../api'
import { useApp } from '../context'
import { validateNewRule } from '../lib/rules'

const MODE_LABEL: Record<Mode, string> = {
  'auto-review': 'Auto-review',
  'always-allow': 'Always allow',
  'needs-approval': 'Needs approval',
  blocked: 'Blocked',
}
const LOCAL_LABEL: Record<PermissionLevel, string> = { ask: 'Ask every time', always: 'Always allow', never: 'Never' }

export function Settings() {
  const { settings, saveSettings, machines } = useApp()
  const [err, setErr] = useState<string | null>(null)
  const [local, setLocal] = useState<PermissionLevel | null>(null)

  useEffect(() => { window.desktop.getLocalToolPermission().then(setLocal).catch((e) => setErr(errText(e))) }, [])

  const save = (patch: Partial<SettingsT>) => {
    setErr(null)
    saveSettings({ ...settings, ...patch }).catch((e) => setErr(errText(e)))
  }
  const zones: string[] = (Intl as unknown as { supportedValuesOf?(k: string): string[] }).supportedValuesOf?.('timeZone') ?? []

  return (
    <div className="page settings">
      <h1>Settings</h1>
      {err && <div className="error-text" role="alert">{err}</div>}

      <section>
        <h2>General</h2>
        <label>Model
          <input list="models" value={settings.model} onChange={(e) => save({ model: e.target.value })} />
          <datalist id="models"><option value={DEFAULT_MODEL} /><option value="claude-opus-5-5" /><option value={REVIEWER_MODEL} /></datalist>
        </label>
        <label>Effort
          <select value={settings.effort} onChange={(e) => save({ effort: e.target.value as Effort })}>
            {(['low', 'medium', 'high'] as Effort[]).map((x) => <option key={x}>{x}</option>)}
          </select>
        </label>
        <label>Timezone
          <input list="zones" value={settings.timezone} onChange={(e) => save({ timezone: e.target.value })} />
          <datalist id="zones">{zones.map((z) => <option key={z} value={z} />)}</datalist>
          <span className="hint">Used for schedules and reminders.</span>
        </label>
        <label>Theme
          <select value={settings.theme} onChange={(e) => save({ theme: e.target.value as SettingsT['theme'] })}>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
          </select>
        </label>
      </section>

      <section>
        <h2>Local execution</h2>
        <label>Let Bots run tools on this computer
          <select
            value={local ?? 'ask'}
            disabled={local === null}
            onChange={(e) => {
              const p = e.target.value as PermissionLevel
              window.desktop.setLocalToolPermission(p).then(() => setLocal(p)).catch((x) => setErr(errText(x)))
            }}
          >
            {(Object.keys(LOCAL_LABEL) as PermissionLevel[]).map((p) => <option key={p} value={p}>{LOCAL_LABEL[p]}</option>)}
          </select>
          <span className="hint">Ask: each command needs your approval in chat. Always: Bots may act without asking. Never: all local tools are refused.</span>
        </label>
      </section>

      <section>
        <h2>Computers</h2>
        {machines.length === 0 ? <p className="empty">No computers connected.</p> : (
          <ul className="list">
            {machines.map((m) => (
              <li key={m.machineId} className="card">
                <div className="card-head"><strong>{m.label}</strong><span className="badge done">{m.localToolPermission}</span></div>
                <div className="muted mono">{m.localRoot}</div>
                <div className="muted">{m.supervised ? 'Supervised' : 'Standalone'} · last seen {new Date(m.lastSeen).toLocaleString()}</div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2>Approval modes</h2>
        {SURFACES.map((s: Surface) => (
          <label key={s}>{SURFACE_TITLES[s]}
            <select
              value={settings.approvalModes[s]}
              onChange={(e) => save({ approvalModes: { ...settings.approvalModes, [s]: e.target.value as Mode } })}
            >
              {MODES.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
            </select>
          </label>
        ))}
      </section>

      <section>
        <h2>Auto-review</h2>
        <label className="check">
          <input
            type="checkbox"
            checked={settings.autoReview.isEnabled}
            onChange={(e) => save({ autoReview: { ...settings.autoReview, isEnabled: e.target.checked } })}
          />
          Review actions automatically before asking you
        </label>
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
      </section>
    </div>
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
    <fieldset>
      <legend>{title} ({rules.length}/{AUTO_REVIEW_LIMITS.maxRules})</legend>
      <ul className="list">
        {rules.map((r, i) => (
          <li key={i} className="card row">
            <span className="grow pre-wrap">{r}</span>
            <button className="btn small" aria-label={`Remove rule: ${r.slice(0, 40)}`} onClick={() => onChange(rules.filter((_, j) => j !== i))}>Remove</button>
          </li>
        ))}
      </ul>
      <textarea
        aria-label={`New ${title.toLowerCase()} rule`}
        rows={2}
        maxLength={AUTO_REVIEW_LIMITS.maxChars + 200}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="Describe in plain language…"
      />
      <div className="row gap">
        <button className="btn small" disabled={!draft.trim() || problem !== null} onClick={add}>Add rule</button>
        <span className="hint">{draft.length}/{AUTO_REVIEW_LIMITS.maxChars}</span>
        {problem && <span className="error-text" role="alert">{problem}</span>}
      </div>
    </fieldset>
  )
}
