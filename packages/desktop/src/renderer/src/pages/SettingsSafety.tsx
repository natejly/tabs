import {
  ACT_ON_OWN_CONFIRMATION_COPY, AUTO_REVIEW_LIMITS, DANGER_IDS, DANGER_LABELS, DEFAULT_ASSISTANT, MODES, needsActConfirmation, PERMISSION_STEPS, SURFACES, SURFACE_TITLES,
  autonomyOfStep, autonomyPatch, stepOfAutonomy, type DangerId, type Mode, type PermissionLevel, type PermissionStep, type Surface,
} from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText } from '../api'
import { useApp } from '../context'
import { validateNewRule } from '../lib/rules'
import { askConfirm, Banner, Segmented, Switch } from '../ui'
import { AUTONOMY, displayedAutonomy } from '../lib/nav'
import { AppViewBlock } from '../components/apps/AppViewBlock'
import { pending, setAutoResume, useRecovery, type AutoResume } from '../lib/recovery'
import { Activity } from './Activity'
import { Sec, type Save } from './common'
import { SettingRow } from './settingRow'

// One vocabulary with the autonomy picker (lib/nav.ts AUTONOMY).
const MODE_LABEL = Object.fromEntries(AUTONOMY.map((m) => [m.id, m.label])) as Record<Mode, string>
const LOCAL_LABEL: Record<PermissionLevel, string> = { ask: 'Ask every time', always: 'Always allow', never: 'Never' }

function KillSwitch() {
  const { halted, stopAll, resume } = useApp()
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const kill = async (fn: () => Promise<void>) => {
    setErr(null); setBusy(true)
    try { await fn() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <div className="field" data-setting="health.kill-switch">
      <div className="row gap-3">
        <span className={`dot ${halted ? 'idle' : 'ok'}`} aria-hidden="true" />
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
      <SettingRow setting="health.local-exec" label="Commands on this Mac" desc="Whether a Bot may run commands on this Mac.">
        {(id) => (
          <>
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
            {err && <span className="error-text" role="alert">{err}</span>}
          </>
        )}
      </SettingRow>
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


/** Stop all Bots: its own card. */
function StopAll() {
  return (
    <Sec title="Stop everything">
      <SettingRow label="Stop all Bots" desc="Stops every Bot, denies waiting approvals and pauses routines.">
        <KillSwitch />
      </SettingRow>
    </Sec>
  )
}

/** Safety: the permission level, what always asks, trusted sites, your data, activity and Stop all. Per-area modes and the free-text rules are Dev mode (Agent tuning). */
export function SafetyPage({ save }: { save: Save }) {
  const { settings, agents, select } = useApp()
  const waitingBots = agents.filter((b) => b.status === 'waiting')
  const waiting = waitingBots.length
  const shown = displayedAutonomy(settings)
  const a = settings.assistant ?? DEFAULT_ASSISTANT
  const [local, setLocal] = useState<PermissionLevel | null>(null)
  useEffect(() => { window.desktop.getLocalToolPermission().then(setLocal).catch(() => {}) }, [])
  const setAutonomy = async (step: PermissionStep) => {
    if (needsActConfirmation(stepOfAutonomy(settings.autonomy), step) && !await askConfirm({ title: 'Act on its own?', body: ACT_ON_OWN_CONFIRMATION_COPY, confirmLabel: 'Turn on' })) return
    const p = autonomyPatch(autonomyOfStep(step))
    await save({ ...p, autonomyOverride: false, assistant: { ...a, decide: p.assistant.decide }, autoReview: { ...settings.autoReview, isEnabled: p.autoReview.isEnabled } })
  }
  const customLocal = local !== null && local !== 'ask'
  const custom = shown === 'custom' || customLocal
  return (
    <>
      <StopAll />
      <Sec title="What Bots can do">
        {custom && (
          <Banner kind="warn" retryLabel="Reset to this level" onRetry={async () => { await setAutonomy(stepOfAutonomy(settings.autonomy)); if (customLocal) await window.desktop.setLocalToolPermission('ask').then(() => setLocal('ask')).catch(() => {}) }}>
            Some areas have custom permissions{customLocal ? ` (commands on this Mac: ${LOCAL_LABEL[local!]})` : ''}. They are set in Dev mode.
          </Banner>
        )}
        <SettingRow setting="autonomy.level" label="How much Bots do on their own" desc={shown === 'custom' ? 'Pick a step to reset the custom areas.' : PERMISSION_STEPS.find((p) => p.autonomy === shown)!.desc}>
          <Segmented<string> label="Autonomy level" value={shown === 'custom' ? '' : stepOfAutonomy(shown)} options={PERMISSION_STEPS.map((p) => ({ value: p.id, label: p.label }))} onChange={(v) => void setAutonomy(v as PermissionStep)} />
        </SettingRow>
        <SettingRow setting="autonomy.waiting" label="Waiting on you" desc={waiting === 0 ? 'Nothing is waiting.' : `${waiting} ${waiting === 1 ? 'Bot is' : 'Bots are'} waiting for you in ${waiting === 1 ? 'its chat' : 'their chats'}.`}>{waiting > 0 && <button type="button" className="btn sm" onClick={() => select(waitingBots[0]!.id, { open: true })}>Open the chat</button>}</SettingRow>
        <div className="stack gap"><span className="item-title">Always ask me before</span><DangerList save={save} /></div>
        <TrustedDomains save={save} />
      </Sec>
      <Sec title="Your data">
        <AppViewBlock id="vault" />
        <AppViewBlock id="backup" />
      </Sec>
      <Activity />
    </>
  )
}

/** Dev mode, Agent tuning: per-area approval modes, Custom settings, commands on this Mac, and the free-text rules. */
export function ApprovalTuning({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
      <Sec title="Approvals by area">
        <ApprovalSection save={save} />
        {settings.autonomyOverride && (
          <SettingRow setting="autonomy.override" label="Custom settings" desc="You changed an area by hand, so the level reads Custom. Turn off to return to the level.">
            <Switch checked label="Custom settings" onChange={(v) => save({ autonomyOverride: v })} />
          </SettingRow>
        )}
        <LocalExecution />
      </Sec>
      <Sec title="Your rules"><AutoReview save={save} /></Sec>
    </>
  )
}

function TrustedDomains({ save }: { save: Save }) {
  const { settings } = useApp()
  const list = settings.trustedDomains ?? []
  const [draft, setDraft] = useState('')
  const add = () => { if (draft.trim()) { void save({ trustedDomains: [...list, draft.trim()] }); setDraft('') } }
  return (
    <>
      <p className="hint desc" data-setting="autonomy.trusted-domains">Sites your Bot may open without asking. Add an address like github.com.</p>
      {list.map((d) => (
        <div key={d} className="row gap">
          <span className="grow">{d}</span>
          <button type="button" className="btn sm ghost" aria-label={`Remove ${d}`} onClick={() => void save({ trustedDomains: list.filter((x) => x !== d) })}>Remove</button>
        </div>
      ))}
      <div className="row gap">
        <input className="grow" aria-label="Add a trusted domain" placeholder="github.com or *.example.org" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} />
        <button type="button" className="btn sm" onClick={add}>Add</button>
      </div>
    </>
  )
}

function ApprovalSection({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
      <p className="hint">How each kind of action is handled. Changing one by hand makes the level Custom.</p>
      {SURFACES.map((s: Surface) => (
        <SettingRow key={s} setting={`autonomy.mode.${s}`} label={SURFACE_TITLES[s]}>
          {(id) => (
            <select id={id} value={settings.approvalModes[s]} onChange={(e) => save({ autonomyOverride: true, approvalModes: { ...settings.approvalModes, [s]: e.target.value as Mode } })}>
              {!MODES.includes(settings.approvalModes[s]) && <option value={settings.approvalModes[s]}>Unknown ({settings.approvalModes[s]})</option>}
              {MODES.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
            </select>
          )}
        </SettingRow>
      ))}
    </>
  )
}

function DangerList({ save }: { save: Save }) {
  const { settings } = useApp()
  const a = settings.assistant ?? DEFAULT_ASSISTANT
  const toggle = (id: DangerId) => {
    const danger = a.danger.includes(id) ? a.danger.filter((d) => d !== id) : [...a.danger, id]
    void save({ assistant: { ...a, danger } })
  }
  return (
    <>
      {DANGER_IDS.map((id, i) => (
        <label key={id} className="check" data-setting={i === 0 ? 'autonomy.danger' : undefined}><input type="checkbox" checked={a.danger.includes(id)} onChange={() => toggle(id)} /> {DANGER_LABELS[id]}</label>
      ))}
    </>
  )
}

/** "Your rules": plain-words allow and block rules the second check reads. */
function AutoReview({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
      <RuleList
        setting="autonomy.allow-rules"
        title="Always allow"
        rules={settings.autoReview.allowInstructions}
        onChange={(r) => save({ autoReview: { ...settings.autoReview, allowInstructions: r } })}
      />
      <RuleList
        setting="autonomy.block-rules"
        title="Never allow"
        rules={settings.autoReview.blockInstructions}
        onChange={(r) => save({ autoReview: { ...settings.autoReview, blockInstructions: r } })}
      />
    </>
  )
}

function RuleList({ setting, title, rules, onChange }: { setting: string; title: string; rules: string[]; onChange(r: string[]): void }) {
  const [draft, setDraft] = useState('')
  const problem = draft.trim() ? validateNewRule(rules, draft) : null
  const add = () => {
    if (validateNewRule(rules, draft)) return
    onChange([...rules, draft.trim()])
    setDraft('')
  }
  return (
    <div className="stack gap" data-setting={setting}>
      <div className="row gap"><span className="grow item-title">{title}</span><span className="hint tnum">{rules.length}/{AUTO_REVIEW_LIMITS.maxRules}</span></div>
      <span className="hint">Write a rule in plain words, one per line.</span>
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

/** What to do with work a crash, quit or sleep cut off. */
export function ResumeSetting() {
  const { autoResume } = useRecovery()
  const [err, setErr] = useState<string | null>(null)
  return (
    <SettingRow setting="autonomy.resume" label="Unfinished work" desc="What to do with work that was cut off when Boathouse reopens.">
      {(id) => (
        <>
          <select id={id} aria-label="Unfinished work" value={autoResume} onChange={(e) => { setErr(null); setAutoResume(e.target.value as AutoResume).catch((x) => setErr(errText(x))) }}>
            <option value="ask">Ask me</option>
            <option value="auto">Automatically</option>
          </select>
          {err && <span className="error-text"> {err}</span>}
        </>
      )}
    </SettingRow>
  )
}
