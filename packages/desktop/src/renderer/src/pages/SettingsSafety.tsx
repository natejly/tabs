import { SecretProviders } from '../plugins/secrets/SecretProviders'
import {
  ACT_ON_OWN_CONFIRMATION_COPY, AUTO_REVIEW_LIMITS, DANGER_IDS, DANGER_LABELS, DEFAULT_ASSISTANT, MODES, needsActConfirmation, PERMISSION_STEPS, SURFACES, SURFACE_TITLES,
  autonomyOfStep, autonomyPatch, stepOfAutonomy, type DangerId, type Mode, type PermissionLevel, type PermissionStep, type Surface,
} from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText, req } from '../api'
import { useApp } from '../context'
import { validateNewRule } from '../lib/rules'
import { askConfirm, Banner, Segmented, Switch, Button, Checkbox } from '../ui'
import { AUTONOMY, botsWithOwnLevel, displayedAutonomy } from '../lib/nav'
import { AppViewBlock } from '../components/apps/AppViewBlock'
import { pending, setAutoResume, useRecovery, type AutoResume } from '../lib/recovery'
import { Activity } from './Activity'
import { MoreBlocks, Sec, type Save } from './common'
import { SettingRow } from './settingRow'
import { t } from '../../../shared/i18n'

// One vocabulary with the autonomy picker (lib/nav.ts AUTONOMY).
const MODE_LABEL = Object.fromEntries(AUTONOMY.map((m) => [m.id, m.label])) as Record<Mode, string>
const LOCAL_LABEL: Record<PermissionLevel, string> = { ask: 'Ask every time', always: 'Always allow', never: 'Never' }

/** Room kept for Secrets (none saved yet) and Backups (off) while they load, so what is below does not jump. */
const VAULT_H = 177, BACKUP_H = 105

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
      <SettingRow setting="health.local-exec" label={t('Commands on this computer')} desc={t('The most this computer allows, whatever the levels below say.')}>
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
          <strong>{t('Bots can run commands on this computer without asking.')}</strong>
          {pendingAlways && (
            <>
              <Checkbox checked={confirmed} onChange={(v) => setConfirmed(v)} label={t('I understand')} />
              <div className="row gap">
                <Button disabled={!confirmed} onClick={() => applyLocal('always')} variant="danger" size="sm">{t('Always allow')}</Button>
                <Button onClick={() => { setPendingAlways(false); setConfirmed(false) }} size="sm">{t('Cancel')}</Button>
              </div>
            </>
          )}
        </div>
      )}
    </>
  )
}


/** Stop all Bots: one row with its status and button. */
function KillSwitch() {
  const { halted, stopAll, resume } = useApp()
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const kill = async (fn: () => Promise<void>) => {
    setErr(null); setBusy(true)
    try { await fn() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <SettingRow setting="health.kill-switch" label={t('Stop all Bots')} desc={t('Also denies waiting approvals and pauses routines.')}>
      <span className={`dot ${halted ? 'idle' : 'ok'}`} aria-hidden="true" />
      <span>{halted ? t('Stopped') : t('Running')}</span>
      {halted
        ? <Button disabled={busy} loading={busy} onClick={() => kill(resume)} variant="primary">{t('Resume')}</Button>
        : <Button disabled={busy} loading={busy} onClick={() => kill(stopAll)} variant="danger">{t('Stop all')}</Button>}
      {err && <span className="error-text" role="alert">{err}</span>}
    </SettingRow>
  )
}

/** Its own card, so the emergency control stands apart (SETTINGS_PATHS.stopAll names it). */
function StopAll() {
  return <Sec title={t('Stop everything')}><KillSwitch /></Sec>
}

/** Safety: the permission level, what always asks, trusted sites, your data, activity and Stop all. Per-area modes and the free-text rules follow. */
export function SafetyPage({ save }: { save: Save }) {
  const { settings, devMode, agents, setEditor } = useApp()
  const shown = displayedAutonomy(settings)
  const own = botsWithOwnLevel(agents, settings.autonomy)
  const a = settings.assistant ?? DEFAULT_ASSISTANT
  const [local, setLocal] = useState<PermissionLevel | null>(null)
  useEffect(() => { window.desktop.getLocalToolPermission().then(setLocal).catch(() => {}) }, [])
  const setAutonomy = async (step: PermissionStep) => {
    if (needsActConfirmation(stepOfAutonomy(settings.autonomy), step) && !await askConfirm({ title: t('Act on its own?'), body: ACT_ON_OWN_CONFIRMATION_COPY, confirmLabel: t('Turn on') })) return
    const p = autonomyPatch(autonomyOfStep(step))
    await save({ ...p, autonomyOverride: false, assistant: { ...a, decide: p.assistant.decide }, autoReview: { ...settings.autoReview, isEnabled: p.autoReview.isEnabled } })
  }
  const customLocal = local !== null && local !== 'ask'
  const custom = shown === 'custom' || customLocal
  return (
    <>
      <StopAll />
      <Sec title={t('What Bots can do')}>
        {custom && (
          <Banner kind="warn" retryLabel="Reset to this level" onRetry={async () => { await setAutonomy(stepOfAutonomy(settings.autonomy)); if (customLocal) await window.desktop.setLocalToolPermission('ask').then(() => setLocal('ask')).catch(() => {}) }}>
            {t('Some areas have custom permissions{v0}. They are set under More, Approvals by area.', { v0: customLocal ? ` (commands on this computer: ${LOCAL_LABEL[local!]})` : '' })}</Banner>
        )}
        <SettingRow setting="autonomy.level" label={t('How much Bots do on their own')} desc={shown === 'custom' ? t('Pick a step to reset the custom areas.') : PERMISSION_STEPS.find((p) => p.autonomy === shown)!.desc}>
          <Segmented<string> label={t('Autonomy level')} value={shown === 'custom' ? '' : stepOfAutonomy(shown)} options={PERMISSION_STEPS.map((p) => ({ value: p.id, label: p.label }))} onChange={(v) => void setAutonomy(v as PermissionStep)} />
        </SettingRow>
        {own.length > 0 && (
          <p className="hint">
            {own.length === 1 ? t('1 Bot has its own level: ') : `${own.length} Bots have their own level: `}
            {own.map((b, i) => <span key={b.id}>{i > 0 && ', '}<Button variant="ghost" size="sm" onClick={() => setEditor({ agent: b, tab: 'general', more: true })}>{b.name}</Button></span>)}
          </p>
        )}
        <div className="stack gap"><span className="item-title">{t('Always ask me before')}</span><DangerList save={save} /></div>
        <TrustedDomains save={save} />
      </Sec>
      <Sec title={t('Your data')}>
        <AppViewBlock id="vault" height={VAULT_H} />
        <AppViewBlock id="backup" height={BACKUP_H} />
      </Sec>
      <MoreBlocks key={custom ? 'custom' : 'level'} defaultOpen={custom}>
        <SecretProviders />
        <ApprovalTuning save={save} />
      </MoreBlocks>
      {devMode && <Activity />}
    </>
  )
}

/** Safety: per-area approval modes, Custom settings, commands on this Mac, and the free-text rules. They decide what a Bot may do, so they are not Dev mode. */
export function ApprovalTuning({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <>
      <Sec title={t('Approvals by area')}>
        <LocalExecution />
        <ApprovalSection save={save} />
        {settings.autonomyOverride && (
          <SettingRow setting="autonomy.override" label={t('Custom settings')} desc={t('Turn off to return to the level.')}>
            <Switch checked label={t('Custom settings')} onChange={(v) => save({ autonomyOverride: v })} />
          </SettingRow>
        )}
      </Sec>
      <Sec title={t('Your rules')}>
        <p className="hint">{t('Checked whenever Tabs decides whether to ask you. A Bot set to run everything without asking skips them.')}</p>
        <AutoReview save={save} />
      </Sec>
    </>
  )
}

function TrustedDomains({ save }: { save: Save }) {
  const { settings } = useApp()
  const list = settings.trustedDomains ?? []
  const [draft, setDraft] = useState('')
  const add = () => { if (draft.trim()) { void save({ trustedDomains: [...list, draft.trim()] }); setDraft('') } }
  return (
    <div className="stack gap" data-setting="autonomy.trusted-domains">
      <span className="item-title">{t('Trusted sites')}</span>
      <p className="hint desc">{t('Sites your Bot may open without asking. Add an address like github.com.')}</p>
      {list.map((d) => (
        <div key={d} className="row gap">
          <span className="grow">{d}</span>
          <Button type="button" aria-label={`Remove ${d}`} onClick={() => void save({ trustedDomains: list.filter((x) => x !== d) })} variant="ghost" size="sm">{t('Remove')}</Button>
        </div>
      ))}
      <div className="row gap">
        <input className="grow" aria-label={t('Add a trusted domain')} placeholder={t('github.com or *.example.org')} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} />
        <Button type="button" onClick={add} size="sm">{t('Add')}</Button>
      </div>
    </div>
  )
}

function ApprovalSection({ save }: { save: Save }) {
  const { settings } = useApp()
  // An area is changed when it differs from the chosen level; with no custom areas there is nothing to reset.
  const level = settings.autonomyOverride ? { approvalModes: autonomyPatch(settings.autonomy).approvalModes } : settings
  return (
    <>
      <p className="hint">{t('How each kind of action is handled. Changing one by hand makes the level Custom.')}</p>
      {SURFACES.map((s: Surface) => (
        <SettingRow key={s} setting={`autonomy.mode.${s}`} defaults={level} label={s === 'box_shell' ? t('Run a command on the Bot\'s computer') : SURFACE_TITLES[s]}>
          {(id) => (
            <select id={id} value={settings.approvalModes[s]} onChange={(e) => save({ autonomyOverride: true, approvalModes: { ...settings.approvalModes, [s]: e.target.value as Mode } })}>
              {!MODES.includes(settings.approvalModes[s]) && <option value={settings.approvalModes[s]}>{t('Unknown ({v0})', { v0: settings.approvalModes[s] })}</option>}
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
        <Checkbox key={id} data-setting={i === 0 ? 'autonomy.danger' : undefined} checked={a.danger.includes(id)} onChange={() => toggle(id)} label={<>{DANGER_LABELS[id]}</>} />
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
        title={t('Always allow')}
        rules={settings.autoReview.allowInstructions}
        onChange={(r) => save({ autoReview: { ...settings.autoReview, allowInstructions: r } })}
      />
      <RuleList
        setting="autonomy.block-rules"
        title={t('Never allow')}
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
      <span className="hint">{t('Write one rule at a time, in plain words.')}</span>
      {rules.length > 0 && (
        <ul className="plain">
          {rules.map((r, i) => (
            <li key={i} className="row gap">
              <span className="grow pre-wrap">{r}</span>
              <Button aria-label={`Remove rule: ${r.slice(0, 40)}`} onClick={() => onChange(rules.filter((_, j) => j !== i))} variant="ghost" size="sm">{t('Remove')}</Button>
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
        placeholder={t('Add a rule…')}
      />
      <div className="row gap">
        <Button disabled={!draft.trim() || problem !== null} onClick={add} size="sm">{t('Add rule')}</Button>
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
    <SettingRow setting="autonomy.resume" label={t('Unfinished work')} desc={t('Work that was cut off, when Tabs reopens.')}>
      {(id) => (
        <>
          <select id={id} aria-label={t('Unfinished work')} value={autoResume} onChange={(e) => { setErr(null); setAutoResume(e.target.value as AutoResume).catch((x) => setErr(errText(x))) }}>
            <option value="ask">{t('Ask me')}</option>
            <option value="auto">{t('Automatically')}</option>
          </select>
          {err && <span className="error-text"> {err}</span>}
        </>
      )}
    </SettingRow>
  )
}

type ServiceState = { supported: boolean; why?: string; installed: boolean; running: boolean; note?: string }

/** P28: the server as a login-start background service, so quitting the app keeps runs going. Off by default. */
export function ServiceSetting() {
  const [st, setSt] = useState<ServiceState | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { req<ServiceState>('GET', '/api/recovery/service').then(setSt).catch(() => setSt(null)) }, [])
  if (!st) return null
  const run = (p: Promise<ServiceState>) => { setBusy(true); setErr(null); p.then(setSt).catch((e) => setErr(errText(e))).finally(() => setBusy(false)) }
  return (
    <SettingRow setting="autonomy.service" label={t('Keep running after quit')} desc={st.supported ? t('A background service keeps work going.') : st.why}>
      {() => (
        <>
          <Switch label={t('Keep running after quit')} checked={st.installed} disabled={!st.supported || busy} onChange={(on) => run(req<ServiceState>('PUT', '/api/recovery/service', { installed: on }))} />
          {st.installed && <Button size="sm" disabled={busy} onClick={() => run(req<ServiceState>('POST', '/api/recovery/service/restart', {}))}>{t('Restart service')}</Button>}
          {st.note && <p className="hint">{st.note}</p>}
          {err && <span className="error-text"> {err}</span>}
        </>
      )}
    </SettingRow>
  )
}
