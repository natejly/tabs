import { useState } from 'react'
import { notifyError, useApp } from '../context'
import { Banner, Button, Switch } from '../ui'
import { PLAIN } from '../lib/plain'
import { errText } from '../api'
import { Sec } from './common'
import { SettingRow } from './settingRow'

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
          <span>Labs holds switches for power users and features still being tried. They can change or go away, and some give a Bot more reach.</span>
          <Button size="sm" onClick={dismiss}>Got it</Button>
        </span>
      </Banner>
    )}
    {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
    <Sec title="Labs">
      <SettingRow setting="general.dev-mode" label={PLAIN.devLabel} desc={PLAIN.devHint}>
        <Switch checked={devMode} label={PLAIN.devLabel} onChange={(v) => { setErr(null); setDevMode(v).catch((e) => setErr(errText(e))) }} />
      </SettingRow>
      <SettingRow setting="labs.workflows" label="Workflows" desc="Run TypeScript files from the workflows folder as durable runs: each step is saved, so a run picks up where it stopped after a restart. Runs pause while this is off. Files you put in that folder run on this Mac with the same reach as the app, so only add ones you wrote or read.">
        <Switch checked={settings.workflowsEnabled === true} label="Workflows" onChange={(v) => void patchSettings({ workflowsEnabled: v }).catch(notifyError)} />
      </SettingRow>
      {devMode && (
        <SettingRow setting="apps.unsigned" label="Allow unsigned plugins" desc="Plugins not signed by Tabs can add skills and MCP servers. Only turn this on for plugins you trust.">
          <Switch checked={settings.allowUnsignedPlugins === true} label="Allow unsigned plugins" onChange={(v) => void patchSettings({ allowUnsignedPlugins: v }).catch(notifyError)} />
        </SettingRow>
      )}
    </Sec>
    </>
  )
}
