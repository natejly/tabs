import { useEffect, useState, type ReactNode } from 'react'
import { rich } from '../../lib/i18nRich'
import { api, errText, type NotifyView } from '../../api'
import { ErrorBanner } from '../../pages/common'
import { askConfirm, Field, Button } from '../../ui'
import { t } from '../../../../shared/i18n'

const IOS = 'https://apps.apple.com/app/ntfy/id1625396347'
const ANDROID = 'https://play.google.com/store/apps/details?id=io.heckel.ntfy'
const open = (url: string) => void window.desktop.openExternal(url).catch(() => {})

/** Phone alerts: the on/off switch (`lead`) and the ntfy setup in one card: install ntfy, get a private topic, send a test. */
export function NotifySetup({ onChanged, setting, lead }: { onChanged(): void; setting?: string; /** The notifications switch row, shown first in the card. */ lead?: ReactNode }) {
  const [cfg, setCfg] = useState<NotifyView | null>(null)
  const [fresh, setFresh] = useState<{ topic: string; link: string } | null>(null)
  const [own, setOwn] = useState({ topic: '', server: '' })
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.notifyConfig().then(setCfg).catch(setErr) }, [])
  const act = async (fn: () => Promise<void>) => { setBusy(true); setErr(null); try { await fn(); onChanged() } catch (e) { setErr(e) } finally { setBusy(false) } }
  const save = (b: { topic?: string; server?: string }) => act(async () => {
    const r = await api.saveNotify(b)
    setCfg(r)
    setFresh(r.generatedTopic ? { topic: r.generatedTopic, link: r.link ?? '' } : null)
    setTest(null)
  })

  return (
    <section className="sec notify-setup" aria-label={t('Phone alerts')} data-setting={setting}>
      <h2 className="sec-title">{t('Phone alerts')}</h2>
      {lead}
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      <details data-setting="general.phone-setup" open={fresh ? true : undefined}>
      <summary>{t('Set up your phone')}</summary>
      <ol className="stack steps">
        <li className="stack">
          <strong>{t('1. Install ntfy on your phone')}</strong>
          <span className="hint desc">{t('ntfy is a free notification app. No account needed.')}</span>
          <span className="row gap"><Button onClick={() => open(IOS)} size="sm">{t('App Store')}</Button><Button onClick={() => open(ANDROID)} size="sm">{t('Google Play')}</Button></span>
        </li>
        <li className="stack">
          <strong>{t('2. Get your private address')}</strong>
          {!cfg?.configured ? (
            <>
              <span className="hint desc">{t('We make a long random address (a "topic") only you know. In ntfy, tap + and subscribe to it.')}</span>
              <span className="row"><Button disabled={busy || !cfg} loading={busy} onClick={() => save({})} variant="primary">{t('Make my address')}</Button></span>
            </>
          ) : (
            <>
              {fresh && (
                <div className="card stack">
                  <span className="hint">{t('Type this into ntfy now. After you leave this page only a shortened form is shown.')}</span>
                  <span className="mono pre-wrap" data-testid="generated-topic">{fresh.topic}</span>
                  <span className="mono hint pre-wrap">{fresh.link}</span>
                  <span className="row"><Button onClick={() => void navigator.clipboard.writeText(fresh.topic)} size="sm">{t('Copy topic')}</Button></span>
                </div>
              )}
              <span className="hint">{rich('Topic <a>{topic}</a> on <b>{server}</b>', { a: (c) => <span className="mono">{c}</span>, b: (c) => <span className="mono">{c}</span> }, { topic: cfg.topic, server: cfg.server })}</span>
            </>
          )}
          <details>
            <summary className="hint">{t('Advanced: use my own topic or server')}</summary>
            <div className="stack">
              <Field label={t('Topic')}>{(id) => <input id={id} className="input" value={own.topic} placeholder={t('8-64 letters, digits, - or _')} maxLength={64} onChange={(e) => setOwn({ ...own, topic: e.target.value })} />}</Field>
              <Field label={t('Server (optional)')}>{(id) => <input id={id} className="input" value={own.server} placeholder={t('https://ntfy.sh')} onChange={(e) => setOwn({ ...own, server: e.target.value })} />}</Field>
              <span className="row"><Button disabled={busy || (!own.topic && !own.server)} onClick={() => save({ ...(own.topic ? { topic: own.topic } : {}), ...(own.server ? { server: own.server } : {}) })} size="sm">{t('Save')}</Button></span>
            </div>
          </details>
        </li>
        <li className="stack">
          <strong>{t('3. Send a test')}</strong>
          <span className="hint desc">{t('Posts one real notification through {v0}.', { v0: cfg?.server ?? 'ntfy.sh' })}</span>
          <span className="row gap">
            <Button disabled={busy || !cfg?.configured} onClick={() => act(async () => {
              try { const r = await api.testNotify(); setTest(r.ok ? { ok: true, text: 'Sent. Check your phone.' } : { ok: false, text: r.result === 'limited' ? 'Too many notifications this hour.' : r.result === 'off' ? 'Notifications are switched off above.' : 'The push did not go through. Check the topic and server.' }) } catch (e) { setTest({ ok: false, text: errText(e) }) }
            })}>{t('Send test')}</Button>
            {cfg?.configured && <Button disabled={busy} onClick={() => void askConfirm({ title: t('Remove your phone address?'), body: 'Your phone stops getting alerts from Tabs until you make a new address and subscribe to it in ntfy.', confirmLabel: t('Remove address'), danger: true }).then((yes) => { if (yes) void act(async () => { await api.removeNotify(); setCfg(await api.notifyConfig()); setFresh(null); setTest(null) }) })} variant="danger">{t('Remove address')}</Button>}
          </span>
          {test && <span className={`badge ${test.ok ? 'ok' : 'bad'}`} role="status">{test.text}</span>}
        </li>
      </ol>
      <p className="hint">{t('Anyone who guesses the topic can read it, so Tabs sends short headlines only.')}</p>
      </details>
    </section>
  )
}
