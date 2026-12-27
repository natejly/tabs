import { useState } from 'react'
import { Button, EmptyState } from '../../ui'
import { t } from '../../../../shared/i18n'

/** gh's own "run gh auth login" text, or GitHub refusing the token. */
const SIGN_IN = /\bgh auth login\b|GitHub answered 401/i

/** What the Pull requests and Issues lists show in place of their rows and filters when the read failed. */
export function ListError({ title, err, retry }: { title: string; err: string; retry(): Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const signIn = SIGN_IN.test(err)
  return (
    <EmptyState title={signIn ? t('GitHub is not signed in') : title} desc={signIn ? t('Run gh auth login on this computer, then try again.') : err}
      action={<Button variant="primary" loading={busy} onClick={() => { setBusy(true); void retry().finally(() => setBusy(false)) }}>{t('Try again')}</Button>} />
  )
}
