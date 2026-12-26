import type { WorkflowDefinitionView, WorkflowRun } from '@boathouse/protocol'
import { useState } from 'react'
import { errText, req } from '../../api'
import { Banner, Button } from '../../ui'
import { t } from '../../../../shared/i18n'

/** A Run button for one loaded definition: it opens a box for the JSON input and starts the run. */
export function RunStart({ def, onStarted }: { def: Pick<WorkflowDefinitionView, 'name' | 'version'>; onStarted(run: WorkflowRun): void }) {
  // One key per opening of the box, so pressing Start twice is one run.
  const [key, setKey] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!key) return <div className="wg-actions"><Button size="sm" aria-label={t('Run {name} version {version}', { name: def.name, version: def.version })} onClick={() => { setKey(crypto.randomUUID()); setErr(null) }}>{t('Run')}</Button></div>
  const start = () => {
    let input: unknown
    if (text.trim()) { try { input = JSON.parse(text) } catch { setErr(t('The input is not valid JSON. Put text in quotes.')); return } }
    setBusy(true); setErr(null)
    req<WorkflowRun>('POST', '/api/workflows/runs', { workflow: def.name, version: def.version, key, ...(input !== undefined ? { input } : {}) })
      .then((run) => { setKey(null); onStarted(run) }).catch((e) => setErr(errText(e))).finally(() => setBusy(false))
  }
  return (
    <div className="wf-start">
      <textarea className="input mono" rows={3} autoFocus spellCheck={false} aria-label={t('Input for {name} (JSON, optional)', { name: def.name })} placeholder={t('Input as JSON, or leave empty')} value={text} onChange={(e) => setText(e.target.value)} />
      {err && <Banner kind="error">{err}</Banner>}
      <div className="wg-actions">
        <Button size="sm" variant="primary" loading={busy} onClick={start}>{t('Start run')}</Button>
        <Button size="sm" variant="ghost" onClick={() => setKey(null)}>{t('Close')}</Button>
      </div>
    </div>
  )
}
