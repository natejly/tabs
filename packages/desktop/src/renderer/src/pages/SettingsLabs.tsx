import { useEffect, useState } from 'react'
import { notifyError, useApp } from '../context'
import { Banner, Button, Switch } from '../ui'
import { PLAIN } from '../lib/plain'
import { errText } from '../api'
import { Sec } from './common'
import { schemaPatch } from '../plugins/SchemaSettings'
import { SettingRow } from './settingRow'
import { t } from '../../../shared/i18n'
import { on } from '../lib/bus'
import { takeWorkflows } from '../lib/workflowsNav'
import { WorkflowsPage } from '../plugins/workflows/WorkflowsPage'

const SEEN = 'boathouse.labsSeen'
const seen = (): boolean => { try { return localStorage.getItem(SEEN) === '1' } catch { return true } }

/** Settings > Labs: switches for power users and features still being tried. A warning shows until it is dismissed once on this device. */
export function LabsPage() {
  const { settings, patchSettings, devMode, setDevMode } = useApp()
  const codeMcp = (settings.plugins?.['code-mcp'] ?? {}) as Record<string, unknown>
  const screenagent = (settings.plugins?.screenagent ?? {}) as Record<string, unknown>
  const [warn, setWarn] = useState(() => !seen())
  const [err, setErr] = useState<string | null>(null)
  const [flows, setFlows] = useState(() => takeWorkflows() && settings.workflowsEnabled === true)
  useEffect(() => on('open-workflows', () => { if (takeWorkflows()) setFlows(true) }), [])
  const dismiss = () => { try { localStorage.setItem(SEEN, '1') } catch { /* no storage: shown again next time */ } setWarn(false) }
  if (flows && settings.workflowsEnabled === true) return <WorkflowsPage onBack={() => setFlows(false)} />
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
      <SettingRow setting="labs.workflows" label={t('Workflows')} desc={t('Run TypeScript files from the workflows folder as durable runs: each step is saved, so a run picks up where it stopped after a restart. Runs pause while this is off. Files you put in that folder run on this Mac with the same reach as the app, so only add ones you wrote or read.')}>
        {settings.workflowsEnabled === true && <Button size="sm" onClick={() => setFlows(true)}>{t('Open')}</Button>}
        <Switch checked={settings.workflowsEnabled === true} label={t('Workflows')} onChange={(v) => void patchSettings({ workflowsEnabled: v }).catch(notifyError)} />
      </SettingRow>
      <SettingRow setting="labs.mcp-gateway" label={t('MCP gateway (unverified)')} desc={t('Coding sessions reach your URL servers through a loopback address on this Mac, so a server token never lands in an agent config. Needs \'Share MCP servers with coding sessions\' on (Settings > Tools).')}>
        <Switch checked={codeMcp.gateway === true} label={t('MCP gateway')} onChange={(v) => void patchSettings(schemaPatch('code-mcp', 'gateway', v) as never).catch(notifyError)} />
      </SettingRow>
      <SettingRow setting="labs.agent-mcp" label={t('Let agents propose MCP servers (unverified)')} desc={t('A coding agent may propose adding, replacing or removing an MCP server. Every change asks you on a card first; keys come only through a secret card.')}>
        <Switch checked={codeMcp.agentAdd === true} label={t('Let agents propose MCP servers')} onChange={(v) => void patchSettings(schemaPatch('code-mcp', 'agentAdd', v) as never).catch(notifyError)} />
      </SettingRow>
      <SettingRow setting="labs.screenagent" label={t('Screen agent (unverified)')} desc={t("Type /screenagent and a task in a Bot's chat, or let a Bot call it, and a screen agent works on that Bot's computer from screenshots, step by step. Each click and key still goes through that Bot's approvals, and Stop ends it.")}>
        <Switch checked={screenagent.enabled === true} label={t('Screen agent')} onChange={(v) => void patchSettings(schemaPatch('screenagent', 'enabled', v) as never).catch(notifyError)} />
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
