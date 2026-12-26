import type { WorkflowTriggerKind, WorkflowTriggerView } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { webhookUrl } from '../../lib/routines'
import { errText, getConnection, req } from '../../api'
import { useApp } from '../../context'
import { Banner, Button, Switch } from '../../ui'
import { Meta, Row } from '../../widgets/kit'
import { t } from '../../../../shared/i18n'

const label = (v: WorkflowTriggerView): string => v.kind === 'every' ? t('Every {time}', { time: v.detail ?? '' }) : v.kind === 'daily' ? t('Daily at {time}', { time: v.detail ?? '' }) : v.kind === 'webhook' ? t('Webhook') : v.kind === 'issues' ? t('New issues') : t('New pull requests that involve you')

/** The triggers the loaded definitions declare. Read once for the list; none when this window may not set them. */
export function useTriggers(key: number) {
  const [list, setList] = useState<WorkflowTriggerView[]>([])
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { req<WorkflowTriggerView[]>('GET', '/api/workflows/triggers').then(setList).catch(() => setList([])) }, [key])
  const set = useCallback((workflow: string, kind: WorkflowTriggerKind, on: boolean) => {
    req<WorkflowTriggerView[]>('PUT', `/api/workflows/triggers/${encodeURIComponent(workflow)}`, { kind, on }).then((l) => { setList(l); setErr(null) }).catch((e) => setErr(errText(e)))
  }, [])
  return { list, err, set }
}

export function Triggers({ workflow, triggers }: { workflow: string; triggers: ReturnType<typeof useTriggers> }) {
  const { settings, toast } = useApp()
  const mine = triggers.list.filter((v) => v.workflow === workflow)
  if (!mine.length) return null
  const copy = (path: string) => void getConnection().then((c) => navigator.clipboard.writeText(webhookUrl(c.url, path))).then(() => toast(t('Webhook URL copied')))
  return (
    <div className="wf-start" data-testid="wf-triggers">
      {mine.map((v) => (
        <Row key={v.kind}>
          <Switch checked={v.on} label={label(v)} showLabel onChange={(on) => triggers.set(workflow, v.kind, on)} />
          {v.path && <Button size="sm" variant="ghost" onClick={() => copy(v.path!)}>{t('Copy URL')}</Button>}
        </Row>
      ))}
      {mine.some((v) => v.kind === 'webhook' && v.on) && settings.allowWebhooks === false && <Meta>{t('Webhooks are off: turn on "Let other apps start routines" in Settings.')}</Meta>}
      {triggers.err && <Banner kind="error">{triggers.err}</Banner>}
    </div>
  )
}
