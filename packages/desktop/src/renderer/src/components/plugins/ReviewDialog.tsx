import { SETTINGS_PATHS } from '@boathouse/protocol'
import type { StageResponse } from '@boathouse/protocol'
import { useState } from 'react'
import { api, errText } from '../../api'
import { formatSize, patchLineClass, reviewWarnings, summarizeDiff } from '../../lib/plugins'
import { Banner, Modal, Switch, Button } from '../../ui'
import { AppIcon } from '../apps/AppIcon'
import { t } from '../../../../shared/i18n'

function Hash({ value }: { value: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => { void navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => {}) }
  return (
    <div className="row gap wrap">
      <span className="mono pre-wrap grow" aria-label={t('SHA-256')}>{value}</span>
      <Button type="button" onClick={copy} size="sm">{copied ? t('Copied') : t('Copy')}</Button>
    </div>
  )
}
export { Hash }

/** Everything in a staged package, in full, before the owner installs it (and the diff against the installed version on update). */
export function ReviewDialog({ stage, onClose, onDone }: { stage: StageResponse; onClose(): void; onDone(): void }) {
  const p = stage.preview
  const u = stage.update
  const upToDate = !!u?.upToDate
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState<boolean | null>(null) // null = not installed yet; else the current "on" state
  const warnings = reviewWarnings(p, u)
  const callouts = u?.diff ? summarizeDiff(u.diff) : []

  const close = () => {
    if (stage.token && done === null) void api.cancelStaged(stage.token).catch(() => {})
    if (done !== null) onDone()
    onClose()
  }
  const install = async () => {
    setBusy(true); setErr(null)
    try {
      const row = await api.installStaged(stage.token!, p.sha256)
      setDone(row.enabledGlobally)
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const turn = async (on: boolean) => {
    setErr(null)
    try { await api.setPluginEnabled(`pkg:${p.id}`, on); setDone(on) } catch (e) { setErr(errText(e)) }
  }

  return (
    <Modal
      size="lg" onClose={close} title={`${u && !upToDate ? 'Update' : 'Review'} ${p.name} ${p.version}`}
      footer={done !== null || upToDate
        ? <Button onClick={close} variant="primary">{t('Done')}</Button>
        : <><Button onClick={close}>{t('Cancel')}</Button><Button disabled={busy} loading={busy} onClick={install} variant="primary">{u ? t('Update') : t('Install (off)')}</Button></>}
    >
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <div className="row gap">
        <AppIcon icon={p.icon} name={p.name} size={44} homepage={p.homepage} />
        <div className="grow stack">
          <strong>{p.name} <span className="hint">v{p.version}{p.author ? ` by ${p.author}` : ''}</span></strong>
          <span className="hint">{p.description}</span>
          {p.homepage && <span className="hint mono">{p.homepage}</span>}
        </div>
      </div>

      {upToDate && <Banner kind="info">{t('Up to date. You already have version {installedVersion} with exactly these contents.', { installedVersion: u!.installedVersion })}</Banner>}
      {done !== null && (
        <div className="card" role="status">
          <div className="row gap"><strong className="grow">{t('Installed, currently {v0}.', { v0: done ? 'on' : 'off' })}</strong><span className="hint">{t('Turn on')}</span><Switch label={`Turn on ${p.name}`} checked={done} onChange={turn} /></div>
          <span className="hint desc">{t('Then choose which Bots use it in {apps}.', { apps: SETTINGS_PATHS.connections })}</span>
        </div>
      )}
      <div className="row gap wrap" aria-label={t('Signature')}>
        <span className={`badge ${p.signature.state === 'signed' ? 'ok' : 'warn'}`}>{p.signature.state === 'signed' ? t('Signed by Tabs') : p.signature.state === 'invalid' ? t('Bad signature') : t('Unsigned')}</span>
        {p.format === 'claude-code' && <span className="badge">{t('Claude Code plugin')}</span>}
        {p.signature.reason && <span className="hint">{p.signature.reason}</span>}
      </div>
      {p.skipped.length > 0 && (
        <section className="stack gap" aria-label={t('Not loaded')}>
          <h3 className="sec-title">{t('Not loaded')}</h3>
          <ul className="list">{p.skipped.map((s) => <li key={`${s.path}${s.reason}`}><div className="grow stack"><span className="mono pre-wrap">{s.path}</span><span className="hint">{s.reason}</span></div></li>)}</ul>
        </section>
      )}
      {done === null && !upToDate && warnings.map((w) => <Banner key={w} kind="warn">{w}</Banner>)}

      {u?.diff && !upToDate && (
        <section className="stack gap" aria-label={t('What changed')}>
          <h3 className="sec-title">{t('What changed since version {installedVersion}', { installedVersion: u.installedVersion })}</h3>
          <ul className="list">{callouts.map((c) => <li key={c}><span className="grow">{c}</span></li>)}</ul>
          {u.diff.added.length > 0 && <p className="hint">{t('Added:')} <span className="mono">{u.diff.added.join(', ')}</span></p>}
          {u.diff.removed.length > 0 && <p className="hint">{t('Removed:')} <span className="mono">{u.diff.removed.join(', ')}</span></p>}
          {u.diff.changed.map((c) => (
            <details key={c.path} className="card">
              <summary className="mono">{c.path}</summary>
              <pre className="diff-pre">{c.patch.split('\n').map((l, i) => <span key={i} className={patchLineClass(l)}>{l}{'\n'}</span>)}</pre>
            </details>
          ))}
        </section>
      )}
      {u && !u.diff && !upToDate && <Banner kind="warn">{t('The installed copy could not be read, so there is nothing to compare. Review the full contents below.')}</Banner>}

      {p.guide && (
        <section className="stack gap" aria-label={t('Guide text')}>
          <h3 className="sec-title">{t('Guide text')}</h3>
          <p className="hint desc">{t('Added to what a Bot is told whenever it has this package.')}</p>
          <pre className="card pre-wrap mono">{p.guide}</pre>
        </section>
      )}
      {p.skills.length > 0 && (
        <section className="stack gap" aria-label={t('Skills')}>
          <h3 className="sec-title">{t('Skills')}</h3>
          {p.skills.map((s) => (
            <details key={s.name} className="card">
              <summary><strong>{s.name}</strong> <span className="hint">{s.description}</span></summary>
              <pre className="pre-wrap mono">{s.body}</pre>
              {s.files.length > 1 && <p className="hint">{t('Files:')} <span className="mono">{s.files.join(', ')}</span></p>}
            </details>
          ))}
        </section>
      )}
      {p.mcp.length > 0 && (
        <section className="stack gap" aria-label={t('MCP servers')}>
          <h3 className="sec-title">{t('MCP servers')}</h3>
          <ul className="list">
            {p.mcp.map((m) => (
              <li key={m.id}><div className="grow stack"><strong>{m.name}</strong><span className="mono pre-wrap">{m.url}</span>
                <span className="hint">{t('Runs on the publisher\'s server; its tool list appears when you connect it. {v0}', { v0: m.auth === 'bearer' ? 'It will ask for a token you enter yourself.' : 'It needs no sign-in.' })}</span></div></li>
            ))}
          </ul>
        </section>
      )}
      <section className="stack gap" aria-label={t('Files')}>
        <h3 className="sec-title">{t('Files')}</h3>
        <ul className="list">{p.files.map((f) => <li key={f.path}><span className="mono grow truncate">{f.path}</span><span className="hint tnum">{formatSize(f.size)}</span></li>)}</ul>
      </section>
      <section className="stack gap" aria-label={t('Pin')}>
        <h3 className="sec-title">{t('Pinned hash')}</h3>
        <p className="hint">{t('SHA-256 of everything above. Any change later needs a new review.')}</p>
        <Hash value={p.sha256} />
      </section>
    </Modal>
  )
}
