import type { AppRow } from '@boathouse/protocol'
import { useState } from 'react'
import { api, errText } from '../../api'
import { Banner, Field, Modal, Button } from '../../ui'
import { t, tn } from '../../../../shared/i18n'

interface Review { tools: { name: string; description: string }[]; hash: string }

/** First connection of an MCP server that a plugin package declared: optional bearer token, read the tools, approve them. */
export function ConnectMcpDialog({ row, onClose, onDone }: { row: AppRow; onClose(): void; onDone(): void }) {
  const [token, setToken] = useState('')
  const [review, setReview] = useState<Review | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const body = token ? { token } : {}
  const run = async (fn: () => Promise<void>) => { setBusy(true); setErr(null); try { await fn() } catch (e) { setErr(errText(e)) } finally { setBusy(false) } }
  return (
    <Modal title={`Connect ${row.name}`} onClose={onClose} footer={
      <>
        <Button onClick={onClose}>{t('Cancel')}</Button>
        {review
          ? <Button disabled={busy} loading={busy} onClick={() => run(async () => { await api.connectApp(row.id, { ...body, step: 'approve', hash: review.hash }); onDone() })} variant="primary">{t('Approve tools')}</Button>
          : <Button disabled={busy || (row.connectFirst?.auth !== undefined && row.connectFirst.auth !== 'none' && !token.trim())} loading={busy} onClick={() => run(async () => setReview((await api.connectApp(row.id, body)) as unknown as Review))} variant="primary">{t('Connect')}</Button>}
      </>
    }>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {(row.connectFirst?.auth === 'bearer' || row.connectFirst?.auth === 'header') && (
        <Field label={row.connectFirst.auth === 'header' ? t('Value for the {header} header', { header: row.connectFirst.header ?? '' }) : t('Bearer token')}>{(id) => <input id={id} className="input" type="password" autoComplete="off" value={token} disabled={!!review} onChange={(e) => setToken(e.target.value)} />}</Field>
      )}
      {!review && <p className="hint desc">{t('Tabs will connect to the server and list its tools. Nothing is approved until you say so.')}</p>}
      {review && (
        <section aria-label={t('Tools')}>
          <p className="hint">{tn(review.tools.length, 'This server offers {n} tool. They are third-party code: read them, then approve. They are pinned, and you review any later change.', 'This server offers {n} tools. They are third-party code: read them, then approve. They are pinned, and you review any later change.')}</p>
          <ul className="list">{review.tools.map((t) => <li key={t.name}><div className="stack grow"><span className="mono">{t.name}</span><span className="hint app-desc">{t.description}</span></div></li>)}</ul>
        </section>
      )}
    </Modal>
  )
}
