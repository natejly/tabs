import { useState } from 'react'
import { Button } from '../../../ui'
import { t } from '../../../../../shared/i18n'
import { visible } from './clean'

/** A long message the owner (or a Bot) sent: the first part, and Show more for the rest. Never cut without a way to read it all. */
export function Clipped({ text, max = 4000 }: { text: string; max?: number }) {
  const [all, setAll] = useState(false)
  if (all || text.length <= max) return <>{visible(text)}</>
  return <>{visible(text.slice(0, max))}{'\u2026 '}<Button size="sm" variant="ghost" className="ct-showmore" data-testid="ct-showmore" onClick={() => setAll(true)}>{t('Show more')}</Button></>
}
