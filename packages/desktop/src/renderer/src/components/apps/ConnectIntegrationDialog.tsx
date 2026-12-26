import type { IntegrationItem } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { useApp } from '../../context'
import { approveReview, canRetrySignIn, classLabel, reviewTools, safeExternal, signInForReview, signsIn, type ConnectDeps, type ReviewView } from '../../lib/integrations'
import { Banner, Button, Field, Modal, Select } from '../../ui'
import { t, tn } from '../../../../shared/i18n'

type Step = 'setup' | 'review' | 'done'
type Guide = { manifest: unknown; consoleUrl: string; redirectUrls: string[] }

/** The real request functions, with the loopback sign-in handled by the desktop main process. */
const deps = (): ConnectDeps => ({ connectApp: (id, body) => api.connectApp(id, body) as unknown as Promise<Record<string, unknown>>, oauthListen: (p) => window.desktop.oauthListen(p), oauthResult: (u) => window.desktop.oauthResult(u) })

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  return <Button type="button" size="sm" icon={done ? 'check' : 'copy'} onClick={() => void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) }).catch(() => {})}>{done ? t('Copied') : label}</Button>
}

/** Bring-your-own app: what to create in the vendor's page, where to paste the redirect addresses and the app manifest. No secret is here. */
function Guide({ item, guide }: { item: IntegrationItem; guide: Guide | null }) {
  const url = safeExternal(guide?.consoleUrl)
  return (
    <section className="byo-guide" aria-label={t('Set up your own app')}>
      <Banner kind="info">{t('{name} needs an app that you create in your own workspace. Tabs keeps its client secret encrypted and never shows it to a Bot.', { name: item.name })}</Banner>
      <ol className="byo-steps">
        <li>{t('Open the app page and choose to create an app from a manifest.')}</li>
        <li>{t('Paste the manifest below and create the app.')}</li>
        <li>{t('Copy the app\'s client ID and client secret into the two fields below.')}</li>
      </ol>
      {url && <div className="row gap"><Button type="button" size="sm" onClick={() => void window.desktop.openExternal(url)}>{t('Open {name}\'s app page', { name: item.name })}</Button></div>}
    </section>
  )
}

/** The redirect addresses and manifest to paste into the vendor's page; below the two fields so those stay in view. */
function GuideDetails({ guide }: { guide: Guide | null }) {
  const manifest = guide ? JSON.stringify(guide.manifest, null, 2) : ''
  return (
    <section className="byo-guide" aria-label={t('App manifest')}>
      {guide && guide.redirectUrls.length > 0 && (
        <Field label={t('Redirect addresses')}>
          <div className="stack">
            {guide.redirectUrls.map((u) => <div key={u} className="row gap"><span className="mono grow truncate">{u}</span><CopyButton text={u} label={t('Copy')} /></div>)}
          </div>
        </Field>
      )}
      {guide && <Field label={t('App manifest')}>{(id) => <><textarea id={id} className="textarea mono" readOnly rows={6} value={manifest} /><div className="row gap"><CopyButton text={manifest} label={t('Copy manifest')} /></div></>}</Field>}
    </section>
  )
}

/**
 * Connect a catalog service: choose access (when the entry has variants), set up your own app (when it is one), sign in (when it signs in), review every tool, then Add.
 * The catalog entry decides the address, client and scopes; this dialog only carries the owner's choices. Nothing is stored before Add.
 */
export function ConnectIntegrationDialog({ item, onClose, onChanged }: { item: IntegrationItem; onClose(): void; onChanged(): void }) {
  const { navigate } = useApp()
  const variants = item.server?.variants ?? []
  const [step, setStep] = useState<Step>('setup')
  const [variant, setVariant] = useState(variants[0]?.id ?? '')
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [review, setReview] = useState<ReviewView | null>(null)
  const [guide, setGuide] = useState<Guide | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const choice = { ...(variant ? { variant } : {}), ...(item.byo ? { clientId: clientId.trim(), clientSecret } : {}) }
  const needsClient = !!item.byo && (!clientId.trim() || !clientSecret)

  useEffect(() => { if (item.byo) void api.integrationManifest(item.id).then(setGuide).catch(() => setGuide(null)) }, [item.byo, item.id])
  useEffect(() => () => setClientSecret(''), [])

  const run = async (fn: () => Promise<void>) => { setBusy(true); setErr(null); try { await fn() } catch (e) { setErr(errText(e)) } finally { setBusy(false) } }
  const next = () => run(async () => {
    try {
      const r = signsIn(item) ? await signInForReview(deps(), item, choice) : await reviewTools(deps(), item, choice)
      setReview(r); setStep('review')
    } finally { setClientSecret('') } // sent once: the owner types it again for another try
  })
  const add = () => run(async () => { await approveReview(deps(), item, choice, review!); setStep('done'); onChanged() })

  const primary = step === 'setup'
    ? <Button variant="primary" disabled={busy || needsClient} loading={busy} onClick={next}>{signsIn(item) ? t('Sign in') : t('Review tools')}</Button>
    : step === 'review' ? <Button variant="primary" disabled={busy} loading={busy} onClick={add}>{t('Add')}</Button> : <Button variant="primary" onClick={onClose}>{t('Done')}</Button>
  const enter = (e: { key: string }) => { if (e.key === 'Enter' && step === 'setup' && !busy && !needsClient) void next() }

  return (
    <Modal title={t('Connect {name}', { name: item.name })} onClose={onClose} footer={<>{step !== 'done' && <Button onClick={onClose}>{t('Cancel')}</Button>}{primary}</>}>
      {err && <Banner kind="error" onDismiss={() => setErr(null)} onRetry={step === 'setup' && canRetrySignIn(item, choice) ? () => void next() : undefined} retryLabel={t('Try again')}>{err}</Banner>}
      {step === 'setup' && (
        <>
          <p className="hint">{item.description}</p>
          {variants.length > 0 && <Select label={t('Access')} value={variant} options={variants.map((v) => ({ value: v.id, label: v.name }))} onChange={setVariant} />}
          {item.byo && (
            <>
              <Guide item={item} guide={guide} />
              <Field label={t('Client ID')}>{(id) => <input id={id} className="input mono" autoComplete="off" value={clientId} onKeyDown={enter} onChange={(e) => setClientId(e.target.value)} />}</Field>
              <Field label={t('Client secret')}>{(id) => <input id={id} className="input mono" type="password" autoComplete="off" value={clientSecret} onKeyDown={enter} onChange={(e) => setClientSecret(e.target.value)} />}</Field>
              {needsClient && <p className="hint">{t('Enter the client ID and client secret to sign in.')}</p>}
              <GuideDetails guide={guide} />
            </>
          )}
          <p className="hint">{signsIn(item) ? t('Sign in opens {name}\'s page in your browser. Tabs keeps the sign-in encrypted and never shows it to a Bot. You review every tool before anything is added.', { name: item.name }) : t('{name} needs no sign-in. You review every tool before anything is added.', { name: item.name })}</p>
        </>
      )}
      {step === 'review' && review && (
        <section aria-label={t('Tools')}>
          <p className="hint">{tn(review.tools.length, 'This service offers {n} tool. They are third-party code: read them, then add. They are pinned, and you review any later change.', 'This service offers {n} tools. They are third-party code: read them, then add. They are pinned, and you review any later change.')}</p>
          <ul className="list">{review.tools.map((tool) => (
            <li key={tool.name}>
              <div className="stack grow"><span className="row gap"><span className="mono">{tool.name}</span>{tool.class && <span className={`badge${tool.class === 'send' || tool.class === 'delete' ? ' warn' : ''}`}>{classLabel(tool.class)}</span>}</span><span className="hint app-desc">{tool.description}</span></div>
            </li>
          ))}</ul>
          {review.scopes && review.scopes.length > 0 && <p className="hint">{t('Access it asks for: {scopes}', { scopes: review.scopes.join(', ') })}</p>}
        </section>
      )}
      {step === 'done' && (
        <section aria-label={t('Connected')}>
          <Banner kind="info">{t('Connected. Every Bot can use it. You can turn it off for one Bot in that Bot\'s apps list.')}</Banner>
          <div className="row gap"><Button type="button" size="sm" onClick={() => { onClose(); navigate('settings:connections') }}>{t('Open Connections')}</Button></div>
        </section>
      )}
    </Modal>
  )
}
