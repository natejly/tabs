import type { SkillCandidate } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { Banner, Field, Modal, Segmented, Spinner, Button, Checkbox } from '../../ui'
import { t } from '../../../../shared/i18n'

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
    <Modal title={t('Add skill')} onClose={onClose} footer={
      <>
        <Button onClick={onClose}>{t('Cancel')}</Button>
        {tab === 'folder'
          ? <Button disabled={busy || !path.trim()} loading={busy} onClick={() => run(() => api.installSkill(path.trim()))} variant="primary">{t('Install')}</Button>
          : <Button disabled={busy || !picked.size} loading={busy} onClick={() => run(() => api.importClaudeSkills([...picked]))} variant="primary">{t('Install {v0}', { v0: picked.size || '' })}</Button>}
      </>
    }>
      <Segmented label={t('Source')} value={tab} onChange={setTab} options={[{ value: 'folder', label: t('From folder') }, { value: 'claude', label: t('From Claude Code') }]} />
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {tab === 'folder' ? (
        <Field label={t('Skill folder (contains SKILL.md)')}>
          {(id) => <div className="row gap"><input id={id} className="input grow" placeholder={t('/Users/you/skills/my-skill')} value={path} onChange={(e) => setPath(e.target.value)} /><Button onClick={() => void pick()}>{t('Choose…')}</Button></div>}
        </Field>
      ) : cands === null ? <Spinner label={t('Looking…')} /> : cands.length === 0 ? <p className="hint">{t('No skills found in ~/.claude/skills.')}</p> : (
        <ul className="list">
          {cands.map((c) => (
            <li key={c.name}>
              <Checkbox disabled={!c.valid || c.installed} className="grow" checked={picked.has(c.name)} onChange={() => toggle(c.name)} label={<><span className="stack"><span>{c.name}{c.installed && <span className="hint"> {t(' · installed')}</span>}</span><span className="hint app-desc">{c.valid ? c.description : c.reason}</span></span></>} />
            </li>
          ))}
        </ul>
      )}
      <p className="hint desc">{t('You can read the full text before turning a skill on for any Bot.')}</p>
    </Modal>
  )
}
