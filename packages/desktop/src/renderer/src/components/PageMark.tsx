import { useBotHasPage, useSessionHasPage } from '../lib/agentPages'
import { Icon } from './icons'
import { t } from '../../../shared/i18n'
import './pagemark.css'

const Mark = ({ className }: { className: string }) => (
  <span className={`page-mark ${className}`} role="img" aria-label={t('Has a page open')} data-testid="page-mark"><Icon name="globe" size={11} /></span>
)
/** The quiet sign on a row whose Bot or coding session opened a page the owner has not seen. */
export const BotPageMark = ({ agentId }: { agentId: string }) => (useBotHasPage(agentId) ? <Mark className="on-tile" /> : null)
export const SessionPageMark = ({ sessionId }: { sessionId: string }) => (useSessionHasPage(sessionId) ? <Mark className="on-row" /> : null)
