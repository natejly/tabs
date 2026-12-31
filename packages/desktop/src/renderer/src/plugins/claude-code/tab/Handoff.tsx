import { CODE_ENGINE_LABELS, engineLabel, isProfileEngine, profileInitials, type CodeEngineOption, type CodeMachine, type CodeSession, type ProfilesRes } from '@tabs/protocol'
import { AccountBadge } from '../AccountBadge'
import { useEffect, useState } from 'react'
import { errText } from '../../../api'
import { useApp } from '../../../context'
import { openItem } from '../../../lib/stage'
import { Banner, Button, Dialog, Select } from '../../../ui'
import { codeApi, profilesApi } from '../api'
import { usePoll } from '../../coding/hooks'
import { tabApi } from './api'
import { t } from '../../../../../shared/i18n'
import './handoff.css'

/** Opens the session a handoff made (or the one a link names) as its own coding tab. */
export const openSession = (id: string, agentId: string, title: string, beside = false): void => openItem({ kind: 'code', ref: id, botId: agentId, title }, beside ? { beside: true } : {})

/** Fork from the session's HEAD or the end of checkpoint `turn`, and open the new session beside this tab. Throws the server's refusal sentence. */
export async function forkAndOpen(s: Pick<CodeSession, 'id' | 'agentId'>, turn?: number): Promise<void> {
  const r = await tabApi.fork(s.id, turn)
  openSession(r.sessionId, s.agentId, r.session.title, true)
}

/** "Continue on…": the engines that are installed, on and signed in, their own models, and what to tell it first. The old session ends; the new one takes over the same worktree. */
export function ContinueDialog({ s, start = 'engine', onClose, onDone }: { s: CodeSession; /** What "Where" opens on. */ start?: 'engine' | 'machine'; onClose: () => void; onDone: (e: unknown | null, id?: string) => void }) {
  const [engines, setEngines] = useState<CodeEngineOption[] | null>(null)
  const [engine, setEngine] = useState('')
  const [model, setModel] = useState('')
  const [prompt, setPrompt] = useState('')
  const [accounts, setAccounts] = useState<ProfilesRes | null>(null)
  const [profile, setProfile] = useState('default')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [where, setWhere] = useState<'engine' | 'machine'>(start)
  const [machines, setMachines] = useState<CodeMachine[] | null>(null)
  const { navigate } = useApp()
  const [target, setTarget] = useState('')
  const [clone, setClone] = useState(false)
  useEffect(() => { void codeApi.machines().then((r) => { const m = r.machines.filter((x) => !x.server && x.peerId && x.canRun); setMachines(m); setTarget((cur) => cur || m[0]?.peerId || '') }).catch(() => setMachines([])) }, [])
  useEffect(() => { void tabApi.engines().then((r) => { setEngines(r.engines); setEngine((cur) => cur || r.engines.find((e) => e.id !== (s.engine ?? 'claude-code'))?.id || r.engines[0]?.id || '') }).catch((e) => setErr(errText(e))) }, [s.engine])
  const cur = engines?.find((e) => e.id === engine)
  useEffect(() => { void profilesApi.list().then(setAccounts).catch(() => setAccounts(null)) }, [])
  const accts = accounts && isProfileEngine(engine) ? accounts[engine] : []
  useEffect(() => { setModel(''); setProfile(engine === (s.engine ?? 'claude-code') && s.profile ? s.profile.id : 'default') }, [engine, s.engine, s.profile]) // the same account when the engine stays, else that engine's Default
  const go = async () => {
    if (where === 'machine') {
      if (!target) return
      setBusy(true); setErr(null)
      try { const r = await tabApi.continueOnMachine(s.id, target, clone); onDone(null, r.id) } catch (e) { setErr(errText(e)); setBusy(false) }
      return
    }
    if (!cur) return
    setBusy(true); setErr(null)
    try { const r = await tabApi.continueOn(s.id, cur.id, model || undefined, prompt.trim() || undefined, profile); onDone(null, r.sessionId) } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <Dialog title={t('Continue on…')} size="sm" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" disabled={(where === 'machine' ? !target : !cur) || busy} onClick={() => void go()}>{t('Continue')}</Button></>}>
      <div className="ct-ho" data-testid="ct-continue">
        {machines && <label className="ct-ho-row"><span>{t('Where')}</span><Select label={t('Where')} value={where} options={[{ value: 'engine', label: t('Another engine, on this computer') }, { value: 'machine', label: t('Another computer, with its code') }]} onChange={(v) => setWhere(v as 'engine' | 'machine')} /></label>}
        {where === 'machine' && machines && !machines.length && <Banner kind="info"><span data-testid="ct-move-none">{t('No other computer is linked yet. It needs its own Tabs, linked to this one.')}</span> <Button size="sm" variant="ghost" data-testid="ct-move-link" onClick={() => { onClose(); navigate('settings:backends#coding.linked-servers') }}>{t('Link a computer')}</Button></Banner>}
        {where === 'machine' && !!machines?.length && (
          <>
            <p className="hint" data-testid="ct-move-machine">{t('Its conversation, unpushed commits, uncommitted edits and new files move to the other computer\'s Tabs, into a new worktree there. This copy stays here, read-only, with a link. Up to 10,000 files and 44 MiB.')}</p>
            <label className="ct-ho-row"><span>{t('Computer')}</span><Select label={t('Computer')} value={target} options={machines.map((m) => ({ value: m.peerId!, label: m.label }))} onChange={setTarget} /></label>
            <label className="ct-ho-row"><input type="checkbox" checked={clone} onChange={(e) => setClone(e.target.checked)} /><span>{t('Clone the project there if it has no copy')}</span></label>
          </>
        )}
        {where === 'engine' && <p className="hint">{t('This session ends and a new one picks up in the same worktree and branch, with a summary of what happened. Nothing is deleted.')}</p>}
        {where === 'engine' && engines && !engines.length && <Banner kind="info">{t('No other coding engine is set up yet.')}</Banner>}
        {where === 'engine' && !!engines?.length && (
          <>
            <label className="ct-ho-row"><span>{t('Engine')}</span><Select label={t('Engine')} value={engine} options={engines.map((e) => ({ value: e.id, label: e.label }))} onChange={setEngine} /></label>
            {!!cur?.models.length && <label className="ct-ho-row"><span>{t('Model')}</span><Select label={t('Model')} value={model} options={[{ value: '', label: t('Engine default') }, ...cur.models.map((m) => ({ value: m.id, label: m.label }))]} onChange={setModel} /></label>}
            {accts.length > 1 && <label className="ct-ho-row"><span>{t('Account')}</span><Select label={t('Account')} value={profile} options={accts.map((a) => ({ value: a.id, label: a.default ? a.name : `${a.badge || profileInitials(a.name)} · ${a.name}` }))} onChange={setProfile} /><AccountBadge p={accts.find((a) => a.id === profile) ?? { name: '', default: true }} /></label>}
            {cur && !cur.enforcesAsk && <p className="hint" data-testid="ct-ho-decides">{t('{label} decides what it asks before running commands or editing; Tabs cannot make it ask first.', { label: cur.label })}</p>}
            <label className="ct-ho-row col"><span>{t('First message (optional)')}</span><textarea aria-label={t('First message')} rows={3} value={prompt} maxLength={8000} placeholder={t('Carry on from where it stopped')} onChange={(e) => setPrompt(e.target.value)} /></label>
          </>
        )}
        {err && <Banner kind="error">{err}</Banner>}
      </div>
    </Dialog>
  )
}

/** "Helper of <parent>": read once (the title never changes under it). A parent that is gone is said so, not linked. */
function HelperOf({ s, parent }: { s: CodeSession; parent: string }) {
  const p = usePoll(() => codeApi.session(parent), null, parent)
  const far = (s as { parent?: { name?: string } }).parent?.name // the server's own record of who started it
  if (p.err && far?.endsWith('on a linked computer')) return <span className="hint" data-testid="ct-helper-of">{t('Helper of {name}', { name: far })}</span>
  if (p.err) return <span className="hint" data-testid="ct-helper-of">{t('Helper of a session that no longer exists')}</span>
  const title = p.data?.title
  return <Button size="sm" variant="ghost" className="ct-link-btn" data-testid="ct-helper-of" disabled={!title} onClick={() => openSession(parent, s.agentId, title ?? 'Coding session', true)}>{title ? `Helper of ${title}` : t('Helper of …')}</Button>
}

/** Where this session came from or went: "Continued on Codex →", "← Continued from Claude Code", "Forked from …". */
export function HandoffLinks({ s }: { s: CodeSession }) {
  const L = ({ link, text }: { link: { sessionId: string; engine?: CodeSession['engine']; title?: string }; text: string }) => <Button size="sm" variant="ghost" className="ct-link-btn" onClick={() => openSession(link.sessionId, s.agentId, link.title ?? 'Coding session')}>{text}</Button>
  const name = (l: { engine?: CodeSession['engine'] }) => CODE_ENGINE_LABELS[l.engine ?? 'claude-code']
  return (
    <>
      {s.delegatedBy && <HelperOf s={s} parent={s.delegatedBy} />}
      {s.continuedOn && <L link={s.continuedOn} text={s.continuedOn.machine ? `Continued on ${s.continuedOn.machine.label} →` : `Continued on ${name(s.continuedOn)} →`} />}
      {s.continuedFrom && <L link={s.continuedFrom} text={`← Continued from ${name(s.continuedFrom)}`} />}
      {s.forkedFrom && <L link={s.forkedFrom} text={`← Forked from ${s.forkedFrom.title ?? engineLabel({ engine: s.forkedFrom.engine })}${s.forkedFrom.turn ? `, turn ${s.forkedFrom.turn}` : ''}`} />}
    </>
  )
}
