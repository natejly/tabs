import { useState } from 'react'
import { Button } from '../../ui'
import { t } from '../../../../shared/i18n'

/** The answer box of a question that lists no options. */
export function FreeAnswer({ disabled, onSend }: { disabled?: boolean; onSend(text: string): void }) {
  const [text, setText] = useState('')
  return (
    <span className="row gap" onClick={(e) => e.stopPropagation()}>
      <input className="input" aria-label={t('Your answer')} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && text.trim()) onSend(text.trim()) }} />
      <Button size="sm" variant="primary" disabled={disabled || !text.trim()} onClick={() => onSend(text.trim())}>{t('Send')}</Button>
    </span>
  )
}
