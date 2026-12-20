import { useState } from 'react'
import { notifyError, useApp } from '../context'
import { Banner, Button, Switch } from '../ui'
import { PLAIN } from '../lib/plain'
import { errText } from '../api'
import { Sec } from './common'
import { SettingRow } from './settingRow'
import { t } from '../../../shared/i18n'

const SEEN = 'boathouse.labsSeen'
const seen = (): boolean => { try { return localStorage.getItem(SEEN) === '1' } catch { return true } }

/** Settings > Labs: switches for power users and features still being tried. A warning shows until it is dismissed once on this device. */
export function LabsPage() {
  const { settings, patchSettings, devMode, setDevMode } = useApp()
  const [warn, setWarn] = useState(() => !seen())
  const [err, setErr] = useState<string | null>(null)
  const dismiss = () => { try { localStorage.setItem(SEEN, '1') } catch { /* no storage: shown again next time */ } setWarn(false) }
  return (
    <>
    {warn && (
      <Banner kind="warn">
        <span className="row gap" style={{ justifyContent: 'space-between', width: '100%' }}>
          <span>{t('Labs holds switches for power users and features still being tried. They can change or go away, and some give a Bot more reach.')}</span>
          <Button size="sm" onClick={dismiss}>{t('Got it')}</Button>
        </span>
      </Banner>
    )}
    {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
    <Sec title={t('Labs')}>
      <SettingRow setting="general.dev-mode" label={PLAIN.devLabel} desc={PLAIN.devHint}>
        <Switch checked={devMode} label={PLAIN.devLabel} onChange={(v) => { setErr(null); setDevMode(v).catch((e) => setErr(errText(e))) }} />
      </SettingRow>
      {devMode && (
        <SettingRow setting="apps.unsigned" label={t('Allow unsigned plugins')} desc={t('Plugins not signed by Tabs can add skills and MCP servers. Only turn this on for plugins you trust.')}>
          <Switch checked={settings.allowUnsignedPlugins === true} label={t('Allow unsigned plugins')} onChange={(v) => void patchSettings({ allowUnsignedPlugins: v }).catch(notifyError)} />
        </SettingRow>
      )}
    </Sec>
    </>
  )
}
