import type { ReactNode } from 'react'
import { useAppOptional } from '../../context'
import { BotCrewmate } from '../crewmate/BotCrewmate'
import { useSourceBot } from './ViewerHeader'
import { Button } from '../../ui'
import { t } from '../../../../shared/i18n'

/** The Bot that made the file, else the chat's Bot, else an anonymous character: the face of every in-viewer state. */
function Face({ agentId, mood, size = 48 }: { agentId?: string; mood: string; size?: number }) {
  const app = useAppOptional()
  const bot = useSourceBot(agentId) ?? app?.selected ?? undefined
  return <BotCrewmate agent={bot ?? { id: 'viewer', name: 'Bot' }} mood={mood} size={size} label={`${bot?.name ?? 'Bot'}, ${mood}`} />
}

function State({ agentId, mood, title, desc, children, role }: { agentId?: string; mood: string; title: string; desc?: string; children?: ReactNode; role?: 'status' | 'alert' }) {
  return (
    <div className="viewer-state" role={role}>
      <Face agentId={agentId} mood={mood} />
      <strong className="viewer-state-title">{title}</strong>
      {desc && <p className="hint viewer-state-desc">{desc}</p>}
      {children && <div className="row gap">{children}</div>}
    </div>
  )
}

/** Thinking while the file loads. */
export const ViewerLoading = ({ name, agentId }: { name: string; agentId?: string }) => <State agentId={agentId} mood="thinking" role="status" title={`Opening ${name}`} />

/** Error mood, the plain message, and the way out. */
export function ViewerError({ name, message, agentId, onRetry, onDownload }: { name: string; message?: string; agentId?: string; onRetry?(): void; onDownload?(): void }) {
  return (
    <State agentId={agentId} mood="error" role="alert" title={`Could not open ${name}`} desc={message ?? t('The file is still in the Library, but the preview did not load.')}>
      {onRetry && <Button type="button" onClick={onRetry} variant="primary" size="sm">{t('Retry')}</Button>}
      {onDownload && <Button type="button" onClick={onDownload} size="sm">{t('Download')}</Button>}
    </State>
  )
}

/** The file was deleted or never existed. A file the owner trashed says so and can be restored right here. */
export const ViewerGone = ({ kind, agentId, onRestore }: { kind: string; agentId?: string; onRestore?(): void }) => (
  <State agentId={agentId} mood="sad" title={kind === 'file' ? t('This file was moved to Trash') : agentId ? `This ${kind} was deleted` : `This ${kind} isn't available`} desc={agentId ? t('It stays in Trash for 30 days.') : t('It may have been deleted, or the link is out of date.')}>
    {onRestore && <Button type="button" onClick={onRestore} size="sm">{t('Restore')}</Button>}
  </State>
)
