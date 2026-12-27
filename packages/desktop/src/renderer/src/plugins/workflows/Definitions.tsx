import type { WorkflowFileCheck, WorkflowFileView, WorkflowRun, WorkflowsView } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { req } from '../../api'
import { ErrorBanner } from '../../pages/common'
import { askConfirm, Banner, Button } from '../../ui'
import { Chip, Meta, Row } from '../../widgets/kit'
import { RunStart } from './RunStart'
import { Triggers, useTriggers } from './Triggers'
import { t, tn } from '../../../../shared/i18n'

const NEW_FILE = `export default {
  name: 'my-workflow',
  version: 1,
  description: 'What this workflow does',
  async run(w: any, input: unknown) {
    const result = await w.step('first', () => 'hello')
    return { result }
  },
}
`
const FILE_NAME = /^[A-Za-z0-9][\w.-]{0,80}\.(?:m?ts|m?js)$/

/** Definitions: the files of the workflows folder, an editor that checks on save, and load errors by file and line. */
export function Definitions({ view, onChanged, onStarted }: { view: WorkflowsView | null; onChanged(): void; onStarted(run: WorkflowRun): void }) {
  const [files, setFiles] = useState<WorkflowFileView[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [file, setFile] = useState<string | null>(null)
  const [isNew, setIsNew] = useState(false)
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [saved, setSaved] = useState('')
  const [result, setResult] = useState<WorkflowFileCheck | null>(null)
  const [busy, setBusy] = useState(false)
  const triggers = useTriggers(view?.definitions.reduce((n, d) => n + d.loadedAt, 0) ?? 0)
  const load = useCallback(() => { req<{ files: WorkflowFileView[] }>('GET', '/api/workflows/files').then((r) => { setFiles(r.files); setErr(null) }).catch(setErr) }, [])
  useEffect(load, [load, view?.errors.length, view?.definitions.length])
  const open = (f: string) => {
    req<{ source: string }>('GET', `/api/workflows/files/${encodeURIComponent(f)}`).then((r) => { setFile(f); setIsNew(false); setName(f); setText(r.source); setSaved(r.source); setResult(null) }).catch(setErr)
  }
  const create = () => { setFile(''); setIsNew(true); setName('my-workflow.ts'); setText(NEW_FILE); setSaved(''); setResult(null) }
  const target = isNew ? name : file ?? ''
  const nameOk = FILE_NAME.test(target)
  const run = async (kind: 'check' | 'save') => {
    setBusy(true); setErr(null)
    try {
      const path = `/api/workflows/files/${encodeURIComponent(target)}`
      const r = kind === 'check' ? await req<WorkflowFileCheck>('POST', `${path}/check`, { source: text }) : await req<WorkflowFileCheck>('PUT', path, { source: text })
      setResult(r)
      if (r.saved) { setSaved(text); setFile(target); setIsNew(false); load(); onChanged() }
    } catch (e) { setErr(e) } finally { setBusy(false) }
  }
  const remove = async () => {
    if (!file || !(await askConfirm({ title: `Delete ${file}?`, body: 'The file is removed. Runs still on a version it defined keep working from the copy saved when it last loaded.', confirmLabel: t('Delete'), danger: true }))) return
    setBusy(true)
    req('DELETE', `/api/workflows/files/${encodeURIComponent(file)}`).then(() => { setFile(null); setResult(null); load(); onChanged() }).catch(setErr).finally(() => setBusy(false))
  }
  const editing = file !== null
  return (
    <div className="wf-defs">
      <ErrorBanner error={err} onRetry={load} />
      {view && view.errors.length > 0 && (
        <Banner kind="warn">
          <span>{view.errors.map((e) => <span key={e.file} className="wf-loaderr"><strong>{e.file}{e.line ? `, line ${e.line}` : ''}</strong>: {e.message}{' '}<Button size="sm" variant="ghost" onClick={() => open(e.file)}>{t('Open')}</Button></span>)}</span>
        </Banner>
      )}
      <div className="wf-defs-grid">
        <div>
          <Row><strong className="grow">{t('Files')}</strong><Button size="sm" icon="plus" onClick={create}>{t('New file')}</Button></Row>
          <Meta>{view?.folder ?? ''}</Meta>
          {files && files.length === 0 && <p className="hint">{t('No workflow files yet. New file starts from a small example.')}</p>}
          <ul className="list">
            {files?.map((f) => (
              <li key={f.file}>
                <Button variant="ghost" size="sm" className="wf-file" aria-current={f.file === file ? 'true' : undefined} onClick={() => open(f.file)}>
                  <span className="truncate">{f.file}</span>{f.error && <Chip tone="bad">{f.error.line ? `Error, line ${f.error.line}` : t('Error')}</Chip>}
                </Button>
                <Meta>{f.defines.length ? f.defines.map((d) => `${d.name} v${d.version}`).join(', ') : t('Defines nothing loaded')}</Meta>
              </li>
            ))}
          </ul>
          {view && view.definitions.length > 0 && (
            <>
              <strong>{t('Loaded definitions')}</strong>
              <ul className="list">{view.definitions.map((d) => <li key={`${d.name}@${d.version}`}><div className="wf-def"><Row><span className="grow truncate">{d.name} v{d.version}</span>{d.latest && <Chip tone="ok">{t('Latest')}</Chip>}</Row><Meta>{tn(d.runs, '{v0}{n} run · {file}', '{v0}{n} runs · {file}', { v0: d.description ? `${d.description} · ` : '', file: d.file })}</Meta>{view.enabled && <RunStart def={d} onStarted={onStarted} />}{view.enabled && d.latest && <Triggers workflow={d.name} triggers={triggers} />}</div></li>)}</ul>
            </>
          )}
        </div>
        <div>
          {!editing && <p className="hint">{t('Pick a file to edit it, or start a new one. Saving checks that the file loads and says which line is wrong; a file that does not load is not saved.')}</p>}
          {editing && (
            <>
              {isNew && <input className="input" aria-label={t('File name')} value={name} placeholder={t('my-workflow.ts')} onChange={(e) => setName(e.target.value)} />}
              {isNew && !nameOk && <Meta>{t('Use letters, digits, - _ and ., ending in .ts, .js, .mts or .mjs.')}</Meta>}
              <textarea className="input mono wf-editor" aria-label={`Source of ${target}`} spellCheck={false} value={text} onChange={(e) => { setText(e.target.value); setResult(null) }} />
              {result && !result.ok && <Banner kind="error">{result.error?.line ? `Line ${result.error.line}: ` : ''}{result.error?.message}</Banner>}
              {result?.ok && <Banner kind="info">{result.saved ? `Saved. ${result.name} v${result.version} is loaded.` : `Looks good: ${result.name} v${result.version} loads.`}</Banner>}
              <div className="wg-actions">
                <Button size="sm" variant="primary" loading={busy} disabled={!nameOk || (text === saved && !isNew)} onClick={() => void run('save')}>{t('Save')}</Button>
                <Button size="sm" disabled={busy || !nameOk} onClick={() => void run('check')}>{t('Check')}</Button>
                {!isNew && <Button size="sm" variant="danger" disabled={busy} onClick={() => void remove()}>{t('Delete')}</Button>}
                <Button size="sm" variant="ghost" onClick={() => { setFile(null); setResult(null) }}>{t('Close')}</Button>
              </div>
              <Meta>{t('Checking runs the file\'s top level on this Mac, the same as loading it.')}</Meta>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
