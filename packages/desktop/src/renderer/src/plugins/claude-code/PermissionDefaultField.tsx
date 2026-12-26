import { CODE_DEFAULT_MODES, CODE_PERMISSIONS, type CodeConfig, type CodePermissionId } from '@boathouse/protocol'
import { useState } from 'react'
import { errText } from '../../api'
import { CODE_FULL_DEFAULT_COPY } from '../../lib/composerMode'
import { startConfig } from '../../lib/startCoding'
import { askConfirm, Field, Select } from '../../ui'
import { codeApi } from './api'
import { t } from '../../../../shared/i18n'

/** Settings > Coding: the permission mode new sessions start in. Saves at once through its own route (the page's Save button never touches it). */
export function PermissionDefaultField({ initial }: { initial?: CodePermissionId }) {
  const [mode, setMode] = useState<CodePermissionId | ''>(initial ?? '')
  const [err, setErr] = useState('')
  const change = async (next: CodePermissionId | '') => {
    if (next === 'skip' && !(await askConfirm({ title: t('Make Full access the default?'), body: CODE_FULL_DEFAULT_COPY, confirmLabel: t('Use Full access'), danger: true }))) return
    try {
      const cfg: CodeConfig = await codeApi.setPermissionDefault(next || null, next === 'skip')
      startConfig.set(cfg)
      setMode(cfg.defaultMode ?? '')
      setErr('')
    } catch (e) { setErr(errText(e)) }
  }
  const hint = CODE_PERMISSIONS.find((p) => p.id === mode)?.desc ?? t('Projects you trust start in Auto. Other folders start the way you last picked.')
  return (
    <Field label={t('Permissions for new coding sessions')}>
      {(id) => <><span data-testid="cc-permission-default"><Select id={id} label={t('Permissions for new coding sessions')} value={mode} onChange={(v) => void change(v as CodePermissionId | '')}
        options={[{ value: '', label: t('Not set') }, ...CODE_DEFAULT_MODES.map((m) => ({ value: m, label: CODE_PERMISSIONS.find((p) => p.id === m)!.label }))]} /></span><span className="hint">{hint} {t('Cursor, Grok and other agents decide for themselves what to ask.')}</span>{err && <span className="error-text" role="alert">{err}</span>}</>}
    </Field>
  )
}
