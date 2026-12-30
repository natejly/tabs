import type { Effort } from '@tabs/protocol'
import { useState, type FC } from 'react'
import { errText } from '../../api'
import { LEVELS, useChatModel, useEffortSupport } from '../../components/ComposerModel'
import { ModelField } from '../../components/ModelSelect'
import { useAppOptional } from '../../context'
import { useBotMode } from '../../lib/botMode'
import { useChatPrefs } from '../../lib/chatPrefs'
import { LEVEL_ITEMS, MODE_LABEL, type ComposerMode } from '../../lib/composerMode'
import { Field } from '../../ui'
import { Select } from '../../ui/Select'
import { ActionButton, Actions, Card, Meta, Row, type WidgetProps } from '../../widgets/kit'
import { t } from '../../../../shared/i18n'

type Save = (p: Promise<unknown>) => void

function Model({ agentId, suggest, save }: { agentId: string; suggest?: { model: string; label: string }; save: Save }) {
  const { prefs, set } = useChatPrefs(agentId)
  const now = useChatModel(agentId)
  const pick = (id: string) => save(set({ model: id === prefs?.botModel ? null : id })) // the Bot's own model is no pick, as in the message box
  return (
    <>
      <Field label={t('Model')}>{(id) => <ModelField id={id} value={now} onChange={pick} />}</Field>
      {suggest && suggest.model !== now && <Actions><ActionButton primary label={t('Switch to {model}', { model: suggest.label })} onClick={() => pick(suggest.model)} /></Actions>}
    </>
  )
}

function EffortRow({ agentId, save }: { agentId: string; save: Save }) {
  const { prefs, set } = useChatPrefs(agentId)
  const takes = useEffortSupport(useChatModel(agentId))
  const def = prefs?.botEffort ?? 'medium'
  if (!takes) return <Row><Meta>{t('This model has no thinking effort to set.')}</Meta></Row>
  return <Field label={t('Thinking effort')}>{(id) => <Select id={id} label={t('Thinking effort')} value={prefs?.effort ?? def} options={LEVELS.map((l) => ({ value: l.id, label: l.label }))} onChange={(v) => save(set({ effort: v === def ? null : v as Effort }))} />}</Field>
}

/** Skip permissions is not on offer here: a Bot asks for this card, so its loosest mode stays in the message box. */
function Permissions({ agentId, save }: { agentId: string; save: Save }) {
  const { mode, set } = useBotMode(agentId)
  return (
    <Field label={t('Permission mode')}>{(id) => (
      <Select id={id} label={t('Permission mode')} value={mode} onChange={(v) => save(set(v as ComposerMode))}
        options={[...LEVEL_ITEMS.map((l) => ({ value: l.id, label: l.label })), ...(mode === 'skip' ? [{ value: 'skip', label: MODE_LABEL.skip }] : [])]} />
    )}</Field>
  )
}

/** The live controls of this chat, posted by the Bot's show_controls. Each saves as the message box does; the server never lets the Bot do it. */
const Controls: FC<WidgetProps> = ({ data, state, act }) => {
  const app = useAppOptional()
  const [err, setErr] = useState('')
  const agentId = String(data?.agentId ?? '')
  const bot = app?.agents.find((a) => a.id === agentId)
  const show: string[] = Array.isArray(data?.show) ? data.show : []
  const save: Save = (p) => { setErr(''); p.catch((e) => setErr(errText(e))) }
  const link = data?.setting as { label: string; page: string; target: string } | undefined
  return (
    <Card>
      <Row><strong className="wg-title">{String(data?.title ?? '')}</strong></Row>
      {state === 'active' && bot && (
        <>
          {show.includes('model') && <Model agentId={agentId} suggest={data?.suggest} save={save} />}
          {show.includes('effort') && <EffortRow agentId={agentId} save={save} />}
          {show.includes('permissions') && <Permissions agentId={agentId} save={save} />}
          {show.length > 0 && <Row><Meta>{t('Changes save at once, for this chat only.')}</Meta></Row>}
          {link && <Row><Meta>{`${link.page} > ${link.label}`}</Meta></Row>}
          {err && <div className="error-text" role="alert">{err}</div>}
          <Actions>
            {link && <ActionButton primary={!data?.suggest} label={t('Open {setting}', { setting: link.label })} onClick={() => app?.navigate(link.target)} />}
            <ActionButton label={t('Done')} onClick={() => void act('done')} />
          </Actions>
        </>
      )}
    </Card>
  )
}

export const renderers: Record<string, FC<WidgetProps>> = { 'chatprefs.controls': Controls }
