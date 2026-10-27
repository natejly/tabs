import type { SkillCandidate } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { Banner, Field, Modal, Segmented, Spinner } from '../../ui'

/** Two ways in: a folder (native picker on desktop) or skills already in Claude Code. Nothing is enabled for any Bot on install. */
export function AddSkillDialog({ onClose, onInstalled }: { onClose(): void; onInstalled(): void }) {
  const [tab, setTab] = useState<'folder' | 'claude'>('folder')
  const [path, setPath] = useState('')
  const [cands, setCands] = useState<SkillCandidate[] | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (tab === 'claude' && !cands) api.claudeSkills().then(setCands).catch((e) => { setErr(errText(e)); setCands([]) })
  }, [tab, cands])

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await fn(); onInstalled() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const pick = async () => { const p = await window.desktop.pickFolder(); if (p) setPath(p) }
  const toggle = (n: string) => setPicked((s) => { const x = new Set(s); x.has(n) ? x.delete(n) : x.add(n); return x })

  return (
    <Modal title="Add skill" onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        {tab === 'folder'
          ? <button className="btn primary" disabled={busy || !path.trim()} aria-busy={busy} onClick={() => run(() => api.installSkill(path.trim()))}>Install</button>
          : <button className="btn primary" disabled={busy || !picked.size} aria-busy={busy} onClick={() => run(() => api.importClaudeSkills([...picked]))}>Install {picked.size || ''}</button>}
      </>
    }>
      <Segmented label="Source" value={tab} onChange={setTab} options={[{ value: 'folder', label: 'From folder' }, { value: 'claude', label: 'From Claude Code' }]} />
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {tab === 'folder' ? (
        <Field label="Skill folder (contains SKILL.md)">
          {(id) => <div className="row gap"><input id={id} className="input grow" placeholder="/Users/you/skills/my-skill" value={path} onChange={(e) => setPath(e.target.value)} /><button className="btn" onClick={() => void pick()}>Choose…</button></div>}
        </Field>
      ) : cands === null ? <Spinner label="Looking…" /> : cands.length === 0 ? <p className="hint">No skills found in ~/.claude/skills.</p> : (
        <ul className="list">
          {cands.map((c) => (
            <li key={c.name}>
              <label className="check grow">
                <input type="checkbox" checked={picked.has(c.name)} disabled={!c.valid || c.installed} onChange={() => toggle(c.name)} />
                <span className="stack"><span>{c.name}{c.installed && <span className="hint"> · installed</span>}</span><span className="hint app-desc">{c.valid ? c.description : c.reason}</span></span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <p className="hint desc">You can read the full text before turning a skill on for any Bot.</p>
    </Modal>
  )
}
