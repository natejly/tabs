import { useId } from 'react'
import { Button } from '../../ui'
import { t } from '../../../../shared/i18n'

/** The Unlock form for a password-protected file. The field clears on submit; the password is sent once per request and kept only in the open viewer's memory. */
export function PasswordPrompt({ incorrect, busy, onSubmit }: { incorrect: boolean; busy?: boolean; onSubmit(password: string): void }) {
  const status = useId()
  return (
    <form className="unlock" onSubmit={(e) => {
      e.preventDefault(); e.stopPropagation()
      const form = e.currentTarget, pw = new FormData(form).get('password')
      form.reset()
      if (typeof pw === 'string' && pw.length > 0) onSubmit(pw)
    }}>
      <p id={status} role={incorrect ? 'alert' : 'status'}>{incorrect ? t('Incorrect password. Try again.') : t('This file requires a password.')}</p>
      <div className="unlock-row">
        <input className="input" type="password" name="password" aria-label={t('File password')} aria-describedby={status} autoComplete="off" autoFocus={incorrect} required />
        <Button type="submit" disabled={busy}>{t('Unlock')}</Button>
      </div>
    </form>
  )
}
