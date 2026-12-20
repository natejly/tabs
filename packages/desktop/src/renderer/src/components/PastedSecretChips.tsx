import { Button } from '../ui'
import { t } from '../../../shared/i18n'

export interface PendingSecret { id: number; name: string; value: string; busy?: boolean }

/** Keys pasted into the composer, held out of the text until the owner secures, pastes or removes each one. */
export function PastedSecretChips({ items, onName, onSecure, onSecureAll, onRaw, onRemove }: {
  items: PendingSecret[]; onName: (id: number, name: string) => void; onSecure: (id: number) => void; onSecureAll: () => void; onRaw: (id: number) => void; onRemove: (id: number) => void
}) {
  if (!items.length) return null
  return (
    <div className="secret-chips" role="group" aria-label={t('Pasted API keys')}>
      {items.map((s) => (
        <span key={s.id} className="page-chip">
          <span className="page-chip-label">{t('Key ••••{v0}', { v0: s.value.slice(-4) })}</span>
          <input className="page-chip-host" aria-label={t('Secret name')} value={s.name} maxLength={40} disabled={s.busy} onChange={(e) => onName(s.id, e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '_'))} />
          <Button variant="ghost" size="sm" disabled={s.busy || !s.name} onClick={() => onSecure(s.id)}>{t('Secure key')}</Button>
          <Button variant="ghost" size="sm" disabled={s.busy} onClick={() => onRaw(s.id)}>{t('Paste as is')}</Button>
          <Button variant="ghost" size="sm" icon="x" aria-label={t('Remove pasted key')} disabled={s.busy} onClick={() => onRemove(s.id)} />
        </span>
      ))}
      {items.length > 1 && <Button variant="ghost" size="sm" onClick={onSecureAll}>{`Secure all (${items.length})`}</Button>}
      <span className="hint">{t('Sending waits until each key is secured or removed. ⌘/Ctrl+Shift+V pastes without this check.')}</span>
    </div>
  )
}
