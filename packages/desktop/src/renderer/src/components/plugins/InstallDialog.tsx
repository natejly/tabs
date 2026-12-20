import type { PickedPackage, StageResponse } from '@boathouse/protocol'
import { useState } from 'react'
import { api, errText } from '../../api'
import { Banner, Field, Modal, Button } from '../../ui'
import { t } from '../../../../shared/i18n'

/** Stage whatever the owner picked: a link, or a folder or zip from this computer (read here, so a remote server can stage it too). */
export async function stagePicked(p: PickedPackage): Promise<StageResponse> {
  return p.kind === 'folder' ? api.stagePackage({ files: p.files, name: p.name }) : api.stageZip(p.data, p.name)
}

export function InstallDialog({ onClose, onStaged }: { onClose(): void; onStaged(s: StageResponse): void }) {
  const [url, setUrl] = useState('')
  const [hash, setHash] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const run = async (fn: () => Promise<StageResponse | null>) => {
    setBusy(true); setErr(null)
    try { const s = await fn(); if (s) onStaged(s) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const hashOk = !hash || /^[0-9a-f]{64}$/i.test(hash.trim())
  return (
    <Modal title={t('Install a plugin')} onClose={onClose} footer={<Button onClick={onClose}>{t('Close')}</Button>}>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <p className="hint">{t('Packages hold text only: skills, remote MCP server addresses and guide text. Nothing runs on your computer, and you read everything before it is installed.')}</p>
      <Field label={t('Link to a package (.zip, https only)')}>{(id) => <input id={id} className="input" placeholder={t('https://example.com/plugin.zip')} value={url} onChange={(e) => setUrl(e.target.value)} />}</Field>
      <Field label={t('Expected SHA-256 (optional)')} error={hashOk ? null : 'A SHA-256 is 64 hex characters'}>{(id) => <input id={id} className="input mono" value={hash} onChange={(e) => setHash(e.target.value)} />}</Field>
      <div><Button disabled={busy || !url.trim() || !hashOk} loading={busy} onClick={() => run(() => api.stagePackage({ url: url.trim(), ...(hash.trim() ? { expectedSha256: hash.trim().toLowerCase() } : {}) }))} variant="primary">{t('Download and review')}</Button></div>
      <hr />
      <p className="hint">{t('Or pick a folder or a zip from this computer.')}</p>
      <div><Button disabled={busy} onClick={() => run(async () => { const p = await window.desktop.pickPackage(); return p ? stagePicked(p) : null })}>{t('Choose folder or zip…')}</Button></div>
    </Modal>
  )
}
