import { useEffect, useRef, useState } from 'react'
import { api, errText, req } from '../api'
import { useApp } from '../context'
import { t } from '../../../shared/i18n'
import { stageText } from '../plugins/sshenv/ssh'
import { remoteBehind, summarize, useDesktopUpdate, useProviderUpdates, useRemoteServers } from '../lib/updates'
import { Button, Dialog } from '../ui'

type Step = 'confirm' | 'working' | 'restart' | 'done'
const COUNTDOWN = 10

/** Sidebar > Update: the app's own update, the outdated coding CLIs and the remote servers (SSH environments) behind this Mac, in one step. Confirm (with what is skipped and how many chats pause), progress with retry, then a restart countdown with Later. */
export function UpdateEverything({ onClose }: { onClose: () => void }) {
  const { agents, settings } = useApp()
  const app = useDesktopUpdate()
  const { state, set } = useProviderUpdates()
  const [step, setStep] = useState<Step>('confirm')
  const [err, setErr] = useState<string | null>(null)
  const [left, setLeft] = useState(COUNTDOWN)
  const remote = useRemoteServers(settings?.plugins?.sshenv?.enabled === true, true)
  const [targets, setTargets] = useState<string[]>([]) // the remote servers this run updates; a poll that no longer lists one as behind must not end the step early
  const sum = summarize(app, state, step === 'confirm' ? remoteBehind(remote.state) : (remote.state?.envs ?? []).filter((e) => targets.includes(e.id)))
  const paused = agents.filter((a) => a.status !== 'idle').length
  const job = state?.job
  const started = useRef(false)
  const [armed, setArmed] = useState(false) // every update has been asked for and the servers read back once: only then can "nothing is busy" mean finished

  const run = async () => {
    setErr(null); setArmed(false); setStep('working'); started.current = true
    try {
      if (sum.updatable.length > 0) set(await api.providerUpdateAll())
      const ids = sum.remote.map((e) => e.id)
      setTargets(ids)
      for (const id of ids) await req('POST', `/api/ssh/envs/${id}/update`) // each server's own stages (download, install, restart, verify) are read back below
      if (ids.length) await remote.reload()
      setArmed(true)
      if (sum.app && app?.phase === 'available') await window.desktop.updates?.download()
    } catch (e) { setErr(errText(e)); setStep('confirm') }
  }
  // working -> restart (or done) once the CLI job and the app download have both finished
  useEffect(() => {
    if (step !== 'working' || !started.current || !armed) return
    const cliDone = sum.updatable.length === 0 || (!!job && job.done)
    const appReady = !sum.app || app?.phase === 'ready'
    const remoteDone = sum.remote.every((e) => !e.busy) // the server reports each one busy from the moment the update starts
    if (cliDone && appReady && remoteDone) setStep(sum.app ? 'restart' : 'done')
    else if (app?.phase === 'error') { setErr(app.error ?? 'The app update failed'); setStep('confirm') }
  }, [step, armed, job, app, sum.app, sum.updatable.length, sum.remote])
  useEffect(() => {
    if (step !== 'restart') return
    if (left <= 0) { void window.desktop.updates?.install(); return }
    const t = setTimeout(() => setLeft((n) => n - 1), 1000)
    return () => clearTimeout(t)
  }, [step, left])

  const remoteFailed = step === 'confirm' ? [] : sum.remote.filter((e) => e.stage === 'failed' || e.stage === 'rolled-back')
  const failed = job?.done ? Object.entries(job.results).filter(([, r]) => !r.ok) : []
  const name = (id: string) => state?.rows.find((r) => r.id === id)?.name ?? id
  return (
    <Dialog title="Update Tabs" size="md" onClose={onClose} footer={
      step === 'confirm' ? <><Button variant="ghost" onClick={onClose}>Not now</Button><Button variant="primary" onClick={() => void run()}>Update</Button></>
        : step === 'working' ? <><Button variant="ghost" onClick={() => void api.providerUpdateCancel().then(set).catch(() => {})}>Cancel</Button></>
        : step === 'restart' ? <><Button variant="ghost" onClick={onClose}>Later</Button><Button variant="primary" onClick={() => void window.desktop.updates?.install()}>Restart now</Button></>
        : <Button variant="primary" onClick={onClose}>Done</Button>}>
      {err && <p className="hint" role="alert">{err}</p>}
      {step === 'confirm' && (
        <ul className="set-list">
          {sum.app && <li>Tabs {app?.next ?? 'update'} (restarts the app)</li>}
          {sum.remote.map((e) => <li key={e.id}>{t('{label} (remote server) runtime {from} to {to}', { label: e.label, from: e.runtimeVersion ?? '', to: remote.state?.latest ?? '' })}</li>)}
          {sum.updatable.map((r) => <li key={r.id}>{r.name} {r.version ?? ''} to {r.latest}</li>)}
          {sum.skipped.map((r) => <li key={r.id} className="hint">{r.name} is not managed by Tabs. Update it yourself with <code>{r.updateCommand}</code>.</li>)}
        </ul>
      )}
      {step === 'confirm' && sum.app && paused > 0 && <p className="hint">{paused} {paused === 1 ? 'chat is' : 'chats are'} working and will pause when Tabs restarts. They pick up again afterwards.</p>}
      {step === 'working' && (
        <>
          <p>{job && !job.done ? `Updating ${name(job.current ?? '')}…` : app && (app.phase === 'downloading' || app.phase === 'available') ? `Downloading Tabs ${app.next ?? ''}…` : 'Working…'}</p>
          {sum.remote.map((e) => <p key={e.id} className="hint">{e.label}: {stageText(e)}</p>)}
          {job && <pre className="set-log">{job.log.slice(-8).join('\n')}</pre>}
        </>
      )}
      {failed.length > 0 && step !== 'confirm' && (
        <p role="alert">{failed.map(([id, r]) => `${name(id)}: ${r.error}`).join('. ')}. <Button size="sm" onClick={() => void run()}>Try again</Button></p>
      )}
      {remoteFailed.length > 0 && <p role="alert">{remoteFailed.map((e) => `${e.label}: ${e.error ?? t('the update failed')}`).join('. ')}. <Button size="sm" onClick={() => { setStep('confirm'); void remote.reload() }}>{t('Review and try again')}</Button></p>}
      {step === 'restart' && <p>Tabs {app?.next} is ready. Restarting in {left} s.</p>}
      {step === 'done' && <p>{failed.length || remoteFailed.length ? t('Finished with errors.') : t('Everything is up to date.')}</p>}
    </Dialog>
  )
}
