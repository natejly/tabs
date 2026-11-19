import { CODE_ENGINE_LABELS, engineLabel, isProfileEngine, type CodeEngineOption, type CodeSession, type ProfilesRes } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText } from '../../../api'
import { openItem } from '../../../lib/stage'
import { Banner, Button, Dialog, MenuTrigger, Select, type MenuEntry } from '../../../ui'
import { profilesApi } from '../api'
import { tabApi } from './api'

/** Opens the session a handoff made (or the one a link names) as its own coding tab. */
export const openSession = (id: string, agentId: string, title: string): void => openItem({ kind: 'code', ref: id, botId: agentId, title }, {})

/** "Continue on…": the engines that are installed, on and signed in, their own models, and what to tell it first. The old session ends; the new one takes over the same worktree. */
export function ContinueDialog({ s, onClose, onDone }: { s: CodeSession; onClose: () => void; onDone: (e: unknown | null, id?: string) => void }) {
  const [engines, setEngines] = useState<CodeEngineOption[] | null>(null)
  const [engine, setEngine] = useState('')
  const [model, setModel] = useState('')
  const [prompt, setPrompt] = useState('')
  const [accounts, setAccounts] = useState<ProfilesRes | null>(null)
  const [profile, setProfile] = useState('default')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { void tabApi.engines().then((r) => { setEngines(r.engines); setEngine((cur) => cur || r.engines.find((e) => e.id !== (s.engine ?? 'claude-code'))?.id || r.engines[0]?.id || '') }).catch((e) => setErr(errText(e))) }, [s.engine])
  const cur = engines?.find((e) => e.id === engine)
  useEffect(() => { void profilesApi.list().then(setAccounts).catch(() => setAccounts(null)) }, [])
  const accts = accounts && isProfileEngine(engine) ? accounts[engine] : []
  useEffect(() => { setModel(''); setProfile(engine === (s.engine ?? 'claude-code') && s.profile ? s.profile.id : 'default') }, [engine, s.engine, s.profile]) // the same account when the engine stays, else that engine's Default
  const go = async () => {
    if (!cur) return
    setBusy(true); setErr(null)
    try { const r = await tabApi.continueOn(s.id, cur.id, model || undefined, prompt.trim() || undefined, profile); onDone(null, r.sessionId) } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <Dialog title="Continue on…" size="sm" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!cur || busy} onClick={() => void go()}>Continue</Button></>}>
      <div className="ct-ho" data-testid="ct-continue">
        <p className="hint">This session ends and a new one picks up in the same worktree and branch, with a summary of what happened. Nothing is deleted.</p>
        {engines && !engines.length && <Banner kind="info">No other coding engine is set up on this Mac yet.</Banner>}
        {!!engines?.length && (
          <>
            <label className="ct-ho-row"><span>Engine</span><Select label="Engine" value={engine} options={engines.map((e) => ({ value: e.id, label: e.label }))} onChange={setEngine} /></label>
            {!!cur?.models.length && <label className="ct-ho-row"><span>Model</span><Select label="Model" value={model} options={[{ value: '', label: 'Engine default' }, ...cur.models.map((m) => ({ value: m.id, label: m.label }))]} onChange={setModel} /></label>}
            {accts.length > 1 && <label className="ct-ho-row"><span>Account</span><Select label="Account" value={profile} options={accts.map((a) => ({ value: a.id, label: a.name }))} onChange={setProfile} /></label>}
            {cur && !cur.enforcesAsk && <p className="hint" data-testid="ct-ho-decides">{cur.label} decides what it asks before running commands or editing; Boathouse cannot make it ask first.</p>}
            <label className="ct-ho-row col"><span>First message (optional)</span><textarea aria-label="First message" rows={3} value={prompt} maxLength={8000} placeholder="Carry on from where it stopped" onChange={(e) => setPrompt(e.target.value)} /></label>
          </>
        )}
        {err && <Banner kind="error">{err}</Banner>}
      </div>
    </Dialog>
  )
}

/** The tab header's "Handoff" menu: Continue on… and Fork from here. */
export function HandoffMenu({ s, busy, run }: { s: CodeSession; busy: boolean; run: (fn: () => Promise<{ sessionId: string } | undefined>) => Promise<void> }) {
  const [dialog, setDialog] = useState(false)
  const items: MenuEntry[] = [
    { label: 'Continue on…', desc: s.continuedOn ? 'Already continued; open the newer session' : 'Same worktree, another engine', disabled: !!s.continuedOn || busy, onSelect: () => setDialog(true) },
    { label: 'Fork from here', desc: 'A new worktree from the current commit', disabled: busy, onSelect: () => void run(() => tabApi.fork(s.id)) },
  ]
  return (
    <>
      <MenuTrigger label="Handoff" items={items} align="end">{(p) => <Button {...p} size="sm" variant="ghost" aria-label="Handoff">Handoff</Button>}</MenuTrigger>
      {dialog && <ContinueDialog s={s} onClose={() => setDialog(false)} onDone={(_e, id) => { setDialog(false); if (id) openSession(id, s.agentId, s.title) }} />}
    </>
  )
}

/** Where this session came from or went: "Continued on Codex →", "← Continued from Claude Code", "Forked from …". */
export function HandoffLinks({ s }: { s: CodeSession }) {
  const L = ({ link, text }: { link: { sessionId: string; engine?: CodeSession['engine']; title?: string }; text: string }) => <Button size="sm" variant="ghost" className="ct-link-btn" onClick={() => openSession(link.sessionId, s.agentId, link.title ?? 'Coding session')}>{text}</Button>
  const name = (l: { engine?: CodeSession['engine'] }) => CODE_ENGINE_LABELS[l.engine ?? 'claude-code']
  return (
    <>
      {s.continuedOn && <L link={s.continuedOn} text={`Continued on ${name(s.continuedOn)} →`} />}
      {s.continuedFrom && <L link={s.continuedFrom} text={`← Continued from ${name(s.continuedFrom)}`} />}
      {s.forkedFrom && <L link={s.forkedFrom} text={`← Forked from ${s.forkedFrom.title ?? engineLabel({ engine: s.forkedFrom.engine })}${s.forkedFrom.turn ? `, turn ${s.forkedFrom.turn}` : ''}`} />}
    </>
  )
}
