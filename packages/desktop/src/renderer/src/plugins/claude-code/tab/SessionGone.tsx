import { t } from '../../../../../shared/i18n'
import { Button, EmptyState } from '../../../ui'

/** A session no server here knows: deleted, or a link from a computer that is not linked to this one. The server says which computers it could not ask, so this is never just an offline one. */
export function SessionGone({ onRetry }: { onRetry(): void }) {
  return <EmptyState title={t('This session is not here')} desc={t('It was deleted, or it is on a computer whose sessions this one cannot see. To see them, add that computer in Settings > Serving > More > Linked servers, then try again.')} action={<Button size="sm" onClick={onRetry}>{t('Try again')}</Button>} />
}
