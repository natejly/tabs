import { SETTINGS_PATHS } from '@boathouse/protocol'
import type { SkillDetail as SkillDetailT } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import { useApp } from '../../context'
import { skillBlurb, skillTitle } from '../../lib/skillText'
import { ErrorBanner, Sec } from '../../pages/common'
import { Avatar, SkeletonList, Switch, Button } from '../../ui'
import { Markdown } from '../Markdown'
import { AppIcon } from './AppIcon'
import { Back } from './AppDetail'
import { t } from '../../../../shared/i18n'

/** The full SKILL.md (read-only), its files, which Bots use it, review-after-change and remove. */
export function SkillDetail({ name, onBack, onChanged }: { name: string; onBack(): void; onChanged(): void }) {
  const { agents, refreshAgents, devMode } = useApp()
  const [s, setS] = useState<SkillDetailT | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const bots = agents.filter((a) => a.kind === 'bot')
  const load = () => api.skill(name).then(setS).catch(setErr)
  useEffect(() => { void load() }, [name])
  useEffect(() => () => clearTimeout(timer.current), [])

  const act = async (fn: () => Promise<unknown>, after?: () => void) => {
    setBusy(true); setErr(null)
    try { await fn(); onChanged(); after?.() } catch (e) { setErr(e) } finally { setBusy(false) }
  }
  const toggle = (id: string, on: boolean) => act(async () => {
    const a = agents.find((x) => x.id === id)!
    const cur = a.skills ?? []
    await api.updateAgent(id, { skills: on ? [...new Set([...cur, name])] : cur.filter((n) => n !== name) })
    await refreshAgents()
  })
  const remove = () => {
    if (!confirming) { setConfirming(true); timer.current = setTimeout(() => setConfirming(false), 6000); return }
    clearTimeout(timer.current)
    void act(() => api.removeSkill(name), onBack)
  }

  return (
    <div className="page app-detail">
      <Back onBack={onBack} />
      <div className="page-head">
        <AppIcon icon="sparkle" name={name} size={52} />
        <div className="grow"><h1 className="page-title">{devMode ? name : skillTitle(name)}</h1><p className="hint">{devMode ? s?.description : skillBlurb(s?.description ?? '')}</p></div>
        <div className="page-actions">
          {s?.source.startsWith('pkg:') ? <Button disabled tip="Remove the package in Settings" variant="danger">{t('Remove')}</Button> : confirming ? <><Button disabled={busy} onClick={remove} variant="danger">{t('Confirm remove')}</Button><Button onClick={() => setConfirming(false)}>{t('Cancel')}</Button></>
            : <Button disabled={busy} onClick={remove} variant="danger">{t('Remove')}</Button>}
        </div>
      </div>
      {s?.source.startsWith('pkg:') && <p className="hint">{t('From the package {v0}. Remove the package in {builtIn}.', { v0: s.source.slice(4), builtIn: SETTINGS_PATHS.builtIn })}</p>}
      {confirming && <p className="hint" role="status">{t('Removes the skill and turns it off for every Bot.')}</p>}
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      {!s ? <SkeletonList rows={3} /> : (
        <>
          {s.status === 'changed' && (
            <div className="card app-review" role="group" aria-label={t('Review changes')}>
              <strong>{t('This skill changed since you installed it')}</strong>
              <p className="hint">{t('It is turned off until you read it below and accept the changes.')}</p>
              <div><Button disabled={busy} onClick={() => act(async () => { await api.acceptSkillChanges(name); await load() })} variant="primary">{t('Accept changes')}</Button></div>
            </div>
          )}
          <Sec title={t('Used by')}>
            <ul className="list">
              {bots.map((a) => (
                <li key={a.id}><Avatar agent={a} size="sm" /><span className="grow truncate">{a.name}</span>
                  <Switch label={`${a.name} can use ${name}`} checked={!!a.skills?.includes(name)} disabled={busy || s.status !== 'ok'} onChange={(v) => toggle(a.id, v)} /></li>
              ))}
            </ul>
          </Sec>
          <section className="sec" aria-label={t('Instructions')}>
            <h2 className="sec-title">{t('SKILL.md')}</h2>
            <div className="card"><Markdown text={s.body} /></div>
          </section>
          <Sec title={t('Files')}>
            <ul className="list">{s.files.map((f) => <li key={f}><span className="mono truncate">{f}</span></li>)}</ul>
          </Sec>
        </>
      )}
    </div>
  )
}
