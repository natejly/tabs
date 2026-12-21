import { useState } from 'react'
import { Button } from '../../ui'
import { t } from '../../../../shared/i18n'

const HINT_KEY = 'boathouse.office.libreOfficeHintDismissed'
const hintDismissed = (): boolean => { try { return localStorage.getItem(HINT_KEY) === '1' } catch { return false } }

/**
 * The one-line "Install LibreOffice for exact ..." banner the Office viewers show when no server renderer exists. Dismissing it is remembered
 * (one key for every Office viewer). `what` finishes the sentence ("slides", "pages"); `pkg` is the Linux package that carries that component.
 */
export function LibreOfficeHint({ what, pkg, text }: { what?: string; pkg: string; /** The whole lead sentence, when "Install LibreOffice for exact <what>" does not fit. */ text?: string }) {
  const [shown, setShown] = useState(() => !hintDismissed())
  const [howTo, setHowTo] = useState(false)
  if (!shown) return null
  return (
    <div className="sheet-banner hint office-hint" role="note">
      <span className="grow">{text ?? `Install LibreOffice for exact ${what}`}.{' '}
        <Button type="button" size="sm" variant="ghost" aria-expanded={howTo} onClick={() => setHowTo(!howTo)}>{howTo ? t('Hide steps') : t('How')}</Button></span>
      <Button type="button" size="sm" variant="ghost" aria-label={t('Dismiss')} tip="Dismiss" icon="x" onClick={() => { setShown(false); try { localStorage.setItem(HINT_KEY, '1') } catch { /* private mode */ } }} />
      {howTo && <span className="office-howto">{t('macOS:')} <code>brew install --cask libreoffice</code> {t('or download it from libreoffice.org. Linux:')} <code>sudo apt install {pkg}</code>{t('. Then reopen this file.')}</span>}
    </div>
  )
}
