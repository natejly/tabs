import type { AppRow, PluginInfo } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, req } from '../../api'
import { notifyError, useApp } from '../../context'
import { openItem } from '../../lib/stage'
import { ErrorBanner, Sec } from '../../pages/common'
import { ServiceRow } from '../../pages/SettingsPlugins'
import { SchemaForm, SchemaSettings } from '../SchemaSettings'
import { BotTabsOn } from './BotTabsOn'
import { useViewActive } from '../../components/KeepAlive'
import { t } from '../../../../shared/i18n'

interface Running { agentId: string; name: string; held: boolean; url: string }

const MAIN = ['window', 'backend']

/** The settings the server plugin declares, split into the two that stay in view and the rest. */
function BrowserFields({ main }: { main: boolean }) {
  const { settings, devMode, patchSettings } = useApp()
  const [fields, setFields] = useState<NonNullable<PluginInfo['settings']>['fields']>([])
  useEffect(() => { api.plugins().then((l) => setFields(l.find((p) => p.id === 'boathouse-browser')?.settings?.fields ?? [])).catch(() => {}) }, [])
  return <SchemaForm id="boathouse-browser" fields={fields.filter((f) => MAIN.includes(f.key) === main)} settings={settings as never} devMode={devMode} save={(p) => patchSettings(p).catch(notifyError)} />
}

/** The Bots whose browser is open right now: show the window, take control, hand back, close. */
function OpenNow({ hideEmpty }: { /** Settings > Browser shows the list only when something is open. */ hideEmpty?: boolean }) {
  const { select } = useApp()
  const [list, setList] = useState<Running[]>([])
  const [err, setErr] = useState<unknown>(null)
  const load = useCallback(() => { req<{ browsers: Running[] }>('GET', '/api/boathouse-browser/status').then((r) => setList(r.browsers)).catch((e) => { if (!hideEmpty) setErr(e) }) }, [hideEmpty])
  const viewActive = useViewActive()
  useEffect(() => { load() }, [load])
  useEffect(() => { if (!viewActive) return; const t = setInterval(load, 3000); return () => clearInterval(t) }, [load, viewActive])
  const post = (id: string, path: string, body?: unknown) => { setErr(null); req('POST', `/api/boathouse-browser/${id}/${path}`, body).then(load).catch(setErr) }
  if (hideEmpty && !list.length && !err) return null
  return (
    <Sec title={t('Open now')}>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      {list.length === 0 && <p className="hint card">{t('No Bot has its browser open. It starts the first time a Bot uses it.')}</p>}
      {list.map((b) => (
        <div key={b.agentId} className="card row gap wrap">
          <div className="grow"><strong>{b.name || t('Bot')}</strong><div className="hint">{b.held ? t('You\'re driving. The Bot is waiting.') : b.url || t('Blank page')}</div></div>
          <button className="btn sm" onClick={() => { openItem({ kind: 'browser', ref: b.agentId, botId: b.agentId, title: t('Browser') }); select(b.agentId) }}>{t('Open on the Stage')}</button>
          <button className="btn sm" onClick={() => post(b.agentId, 'show')}>{t('Show window')}</button>
          {b.held ? <button className="btn sm primary" onClick={() => post(b.agentId, 'control', { on: false })}>{t('Hand back')}</button> : <button className="btn sm" onClick={() => post(b.agentId, 'control', { on: true })}>{t('Take control')}</button>}
          <button className="btn sm danger" onClick={() => post(b.agentId, 'stop')}>{t('Close')}</button>
        </div>
      ))}
    </Sec>
  )
}

/** Settings > Browser > Bots' browser: which engine, its window, where it runs, and which computer. */
export function BotsBrowser() {
  return (
    <>
      <Sec title={t("Bots' browser")} setting="general.bot-browser">
        <ServiceRow slot="browser" setting="services.browser" label={t('Browser engine')} />
        <BrowserFields main />
        <BotTabsOn />
      </Sec>
      <OpenNow hideEmpty />
    </>
  )
}

/** The rest of the Bots' browser settings, for the page's More fold. */
export function BotsBrowserMore() {
  return <Sec title={t("More for Bots' browsers")}><BrowserFields main={false} /></Sec>
}

/** Apps > Tabs browser: all its settings, and the browsers open right now. */
export function BrowserView(_: { plugin: AppRow; onChanged(): void }) {
  const { patchSettings } = useApp()
  const [saveErr, setSaveErr] = useState<unknown>(null)
  const save = (patch: Parameters<typeof patchSettings>[0]) => { setSaveErr(null); return patchSettings(patch).catch(setSaveErr) } // context reverts the control; this says why
  return (
    <>
      <Sec title={t("Bots' browser")}>
        <ErrorBanner error={saveErr} onDismiss={() => setSaveErr(null)} />
        <SchemaSettings id="boathouse-browser" save={save} />
      </Sec>
      <OpenNow />
    </>
  )
}
