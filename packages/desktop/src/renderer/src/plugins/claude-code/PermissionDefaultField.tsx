import { CODE_DEFAULT_MODES, CODE_PERMISSIONS, type CodeConfig, type CodePermissionId } from '@boathouse/protocol'
import { useState } from 'react'
import { errText } from '../../api'
import { CODE_FULL_DEFAULT_COPY } from '../../lib/composerMode'
import { startConfig } from '../../lib/startCoding'
import { SettingRow } from '../../pages/settingRow'
import { askConfirm, Select } from '../../ui'
import { codeApi } from './api'
import { t } from '../../../../shared/i18n'

/** The permission mode new sessions start in. Saves at once through its own route. */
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
  return (
    <SettingRow setting="coding.permission-default" label={t('Permissions for new sessions')} desc={t('Not set: trusted projects use Auto, others your last pick.')}>
      <div className="stack gap-1">
        <span data-testid="cc-permission-default"><Select label={t('Permissions for new sessions')} value={mode} onChange={(v) => void change(v as CodePermissionId | '')}
          options={[{ value: '', label: t('Not set') }, ...CODE_DEFAULT_MODES.map((m) => ({ value: m, label: CODE_PERMISSIONS.find((p) => p.id === m)!.label }))]} /></span>
        <span className="hint">{[CODE_PERMISSIONS.find((p) => p.id === mode)?.desc, t('Cursor, Grok and other agents decide for themselves what to ask.')].filter(Boolean).join(' ')}</span>
        {err && <span className="error-text" role="alert">{err}</span>}
      </div>
    </SettingRow>
  )
}
