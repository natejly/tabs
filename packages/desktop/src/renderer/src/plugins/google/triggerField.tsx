import { composeKey } from './accountsLib'
import { Field } from '../../ui'
import { useGoogleAccounts } from './accounts'
import { t } from '../../../../shared/i18n'

/** Which Google account new-mail routines watch; composes into the trigger key with the label. */
function AccountField({ value, onChange }: { value: string; onChange(v: string): void }) {
  const { accounts } = useGoogleAccounts()
  return (
    <Field label={t('Account')}>
      {(id) => (
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">{t('All accounts')}</option>
          {(accounts ?? []).map((a) => <option key={a.id} value={a.id}>{a.label ? `${a.label} (${a.email})` : a.email}</option>)}
        </select>
      )}
    </Field>
  )
}

export const gmailTriggerField = Object.assign(AccountField, { compose: composeKey })
