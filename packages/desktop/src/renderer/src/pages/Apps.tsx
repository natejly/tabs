import { skillBlurb, skillTitle } from '../lib/skillText'
import { useAppsFilter } from '../lib/appsFilter'
import { SETTINGS_PAGE_LABELS } from '@boathouse/protocol'
import type { AppRow, RecommendedItem, RecommendedResponse, Skill, StageResponse } from '@boathouse/protocol'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { api } from '../api'
import { AddMcpDialog } from '../components/apps/AddMcpDialog'
import { AddSkillDialog } from '../components/apps/AddSkillDialog'
import { AppDetail } from '../components/apps/AppDetail'
import { AppIcon } from '../components/apps/AppIcon'
import { Card } from '../components/apps/AppCard'
import { ReviewDialog } from '../components/plugins/ReviewDialog'
import { ConnectButton } from '../components/apps/ConnectButton'
import { SkillDetail } from '../components/apps/SkillDetail'
import { Icon } from '../components/icons'
import { HiddenSkills } from '../components/HiddenSkills'
import { notifyError, useApp } from '../context'
import { on } from '../lib/bus'
import { defaultBadge, pillOf } from '../lib/apps'
import { groupPage, openCodingServerDialog, pluginCards, splitConnections, suggestions } from '../lib/plugins'
import { groupItems } from '../lib/integrations'
import { AddCustomServer } from '../components/apps/AddCustomServer'
import { useCatalog } from './Integrations'
import { takeOpenApp } from '../lib/tour'
import { Banner, Button, EmptyState, SkeletonList } from '../ui'
import { ErrorBanner } from './common'
import { PluginAdmin } from './SettingsPlugins'
import { SettingRow } from './settingRow'
import { t } from '../../../shared/i18n'

type Open = { type: 'app'; id: string; connect?: boolean; account?: string } | { type: 'skill'; name: string } | null

export { Card } // the grid card moved to components/apps/AppCard.tsx (a test can import it without the page); callers keep this path

function AddCard({ label, onClick }: { label: string; onClick(): void }) {
  return <button type="button" className="app-card app-add" onClick={onClick}><Icon name="plus" size={16} /> <span>{label}</span></button>
}

function Group({ title, help, setting, children }: { title: string; help?: string; setting: string; children: ReactNode }) {
  return <section className="sec app-group" aria-label={title} data-setting={setting}><h2 className="sec-title">{title}</h2>{help && <p className="hint">{help}</p>}{children}</section>
}

const Grid = ({ children }: { children: ReactNode }) => <div className="app-grid">{children}</div>

/**
 * Settings > Connections: what is connected, what can be added, the plugin blocks (tools for coding sessions), skills, then the blocks ordered 50 and up.
 * `view="engines"` (Dev mode, Engines & plugins) shows only the built-in features.
 */
export function Apps({ onDetail, view = 'connections', blocks = [] }: { onDetail?(open: boolean): void; view?: 'connections' | 'engines'; blocks?: { order: number; node: ReactNode }[] } = {}) {
  const { devMode, navigate, settings, patchSettings } = useApp()
  const main = view === 'connections'
  const [rows, setRows] = useState<AppRow[] | null>(null)
  const [skills, setSkills] = useState<Skill[] | null>(null)
  const q = useAppsFilter() // the Settings search box above narrows this list
  const [err, setErr] = useState<unknown>(null)
  const [open, setOpen] = useState<Open>(() => { const t = takeOpenApp(); return t?.id ? { type: 'app', ...t } : null })
  const [dialog, setDialog] = useState<'ask' | 'mcp' | 'skill' | null>(null)
  const [recs, setRecs] = useState<RecommendedResponse | null>(null)
  const [preset, setPreset] = useState<RecommendedItem | null>(null)
  const [review, setReview] = useState<StageResponse | null>(null)

  const loadRows = useCallback(() => {
    api.managePlugins().then(setRows).catch((e) => { setErr(e); setRows((r) => r ?? []) })
    if (main) api.recommended().then(setRecs).catch(() => setRecs(null)) // a missing list only drops the tags
  }, [main])
  const load = useCallback(() => {
    setErr(null)
    loadRows()
    api.skills().then(setSkills).catch((e) => { setErr(e); setSkills((s) => s ?? []) })
  }, [loadRows])
  useEffect(load, [load])
  const catalog = useCatalog(rows ?? [], { active: main, reload: loadRows, onArrive: useCallback(() => setOpen(null), []) })

  // An empty id closes whatever is open (a Settings search result on the list itself).
  useEffect(() => on('apps:open', () => { const t = takeOpenApp(); if (t) { catalog.close(); setOpen(t.id ? { type: 'app', ...t } : null); load() } }), [load]) // eslint-disable-line react-hooks/exhaustive-deps

  const detail = open !== null || catalog.detail !== null
  useEffect(() => { onDetail?.(detail) }, [detail, onDetail])
  useEffect(() => () => onDetail?.(false), [onDetail])
  const back = () => { setOpen(null); load(); catalog.load() }
  const row = open?.type === 'app' ? rows?.find((r) => r.id === open.id) : undefined
  const isPlugin = !!row && (row.kind === 'builtin' && !row.app || row.id.startsWith('pkg:'))
  const reviewer = review && <ReviewDialog stage={review} onClose={() => setReview(null)} onDone={load} />
  if (open?.type === 'app' && row) return <><AppDetail row={row} from={main ? undefined : SETTINGS_PAGE_LABELS['advanced/engines']} onBack={back} onChanged={load} autoConnect={open.connect} reconnect={open.account} onOpen={(id) => setOpen({ type: 'app', id })} extra={<>{isPlugin ? <PluginAdmin r={row} onBack={back} reload={load} onStage={setReview} /> : undefined}</>} />{reviewer}</>
  if (open?.type === 'skill') return <SkillDetail name={open.name} onBack={back} onChanged={load} />
  if (catalog.detail) return <>{catalog.detail}{catalog.dialog}</>

  const { apps, services, addApps, catalog: addable } = splitConnections(rows ?? [], catalog.items ?? [], q)
  const plugins = pluginCards(rows ?? [], groupPage(rows ?? [], q, devMode).plugins, q)
  const needle = q.toLowerCase().trim()
  const tips = suggestions(recs?.items ?? [])
  const extra = tips.extra.filter((r) => !needle || `${r.name} ${r.benefit}`.toLowerCase().includes(needle))
  const mine = skills?.filter((s) => !needle || `${s.name} ${s.description}`.toLowerCase().includes(needle)) ?? []

  const hide = (r: RecommendedItem) => <Button type="button" size="sm" variant="ghost" aria-label={t('Hide the suggestion for {name}', { name: r.name })} onClick={() => { setRecs({ items: recs!.items.filter((x) => x.id !== r.id), hidden: recs!.hidden + 1 }); api.dismissRecommended(r.id).then(setRecs).catch(() => load()) }}>{t('Hide')}</Button>
  const appCard = (r: AppRow) => {
    const connect = r.connect && r.state === 'needs_connection'
    // Core stands in for its folded plugins: it is not ready while any of them needs setup, so their Connect prompts stay visible.
    const p = r.includes?.some((i) => i.state !== 'ready') && r.state === 'ready' ? { label: t('Needs setup'), tone: 'warn' } : connect && !r.account ? { label: '', tone: '' } : pillOf(r) // the Connect button says it
    const desc = r.includes?.length ? `Includes ${[...new Set(r.includes.map((i) => i.section))].join(', ')}` : r.description
    const tip = tips.forApp(r.id)
    return <Card key={r.id} icon={<AppIcon icon={r.icon} name={r.name} homepage={r.homepage} />} title={r.name} desc={desc} pill={p.label} tone={p.tone} tag={tip ? t('Suggested') : undefined} badge={r.defaultOn === false ? defaultBadge(r) : null} sub={r.account?.label} onClick={() => setOpen({ type: 'app', id: r.id })}
      footer={connect || tip ? <span className="row gap wrap">{connect && <ConnectButton quiet row={r} onChanged={load} onOpenApp={() => setOpen({ type: 'app', id: r.id })} />}{tip && hide(tip)}</span> : undefined} />
  }
  const start = (r: RecommendedItem) => {
    if (r.how.kind === 'navigate') navigate(r.how.target)
    else { setPreset(r); setDialog('mcp') }
  }
  const extraCard = (r: RecommendedItem) => {
    const desktopOnly = r.how.kind === 'local' && !window.desktop // a local program is added from the desktop app
    const go = () => r.available && !desktopOnly && start(r)
    return <Card key={r.id} icon={<AppIcon icon={r.icon} name={r.name} homepage={r.homepage} />} title={r.name} desc={r.available ? r.benefit : (r.reason ?? r.benefit)} pill={r.available ? '' : t('Unavailable')} tone="warn" tag={t('Suggested')} onClick={go}
      footer={<span className="row gap wrap">
        <Button type="button" size="sm" disabled={!r.available || desktopOnly} onClick={go}>{r.how.kind === 'navigate' ? r.how.label : t('Add')}</Button>
        {hide(r)}
        {desktopOnly && <span className="hint">{t('Open the desktop app to add this.')}</span>}
      </span>} />
  }
  const serviceCard = (i: (typeof addable)[number]) => {
    const tip = tips.forService(i.id)
    return catalog.card(i, tip ? { tag: t('Suggested'), footer: hide(tip) } : undefined)
  }
  // Suggested first inside each group.
  const first = <T,>(list: T[], is: (x: T) => boolean): T[] => [...list.filter(is), ...list.filter((x) => !is(x))]
  const groups = groupItems(addable, '')
  const before = blocks.filter((b) => b.order < 50), after = blocks.filter((b) => b.order >= 50)
  return ( // each group is a direct child of the Settings page, like every other page's groups
    <>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      {catalog.err && <Banner kind="error" onRetry={catalog.load} onDismiss={catalog.clearErr}>{catalog.err}</Banner>}
      {catalog.unknown && <Banner kind="info" onDismiss={catalog.clearUnknown}>{t('That service is not in the list.')}</Banner>}
      {rows === null || skills === null || (main && catalog.items === null) ? <SkeletonList rows={4} /> : (
        <>
          {main && <>
            <Group title={t('Connected')} help={t('Accounts and services your Bots can use.')} setting="apps.list">
              {apps.length || services.length ? <Grid>{apps.map(appCard)}{services.map((i) => catalog.card(i))}</Grid> : !needle && <p className="hint">{t('Nothing is connected yet.')}</p>}
            </Group>
            <Group title={t('Add a service')} help={t('Connect one and review its tools.')} setting="integrations.list">
              {(addApps.length > 0 || extra.length > 0) && <Grid>{first(addApps, (r) => !!tips.forApp(r.id)).map(appCard)}{extra.map(extraCard)}</Grid>}
              {groups.map((g) => (
                <div key={g.category} className="stack" role="group" aria-label={g.title}>
                  <h3 className="hint">{g.title}</h3>
                  <Grid>{first(g.items, (i) => !!tips.forService(i.id)).map(serviceCard)}</Grid>
                </div>
              ))}
              <div className="row gap wrap">
                <span data-setting="apps.add-server"><Button type="button" icon="plus" onClick={() => setDialog('ask')}>{t('Add a custom server')}</Button></span>
                {!!recs?.hidden && <Button type="button" variant="ghost" onClick={() => api.restoreRecommended().then(setRecs).catch(() => load())}>{t('Show hidden suggestions')}</Button>}
              </div>
            </Group>
          </>}
          {view === 'engines' && <Group title={t('Built-in features')} help={t('Built-in abilities you can turn on or off.')} setting="apps.plugins"><Grid>{plugins.map(appCard)}</Grid></Group>}
          {before.map((b) => b.node)}
          {main && <Group title={t('Skills')} help={t('Step-by-step know-how a Bot follows for a kind of task.')} setting="apps.skills">
            <Grid>
              {mine.map((s) => (
                <Card key={s.name} icon={<AppIcon icon="sparkle" name={s.name} />} title={devMode ? s.name : skillTitle(s.name)} desc={devMode ? s.description : skillBlurb(s.description)}
                  pill={s.status === 'ok' ? '' : t('Review changes')} tone="warn" onClick={() => setOpen({ type: 'skill', name: s.name })} />
              ))}
              <AddCard label={t('Add skill')} onClick={() => setDialog('skill')} />
            </Grid>
            <SettingRow setting="chat.hidden-skills" label={t('Hidden skills')} desc={t('Kept out of menus and hidden from Bots.')}>
              <HiddenSkills hidden={settings.disabledSkills ?? []} save={(next) => void patchSettings({ disabledSkills: next }).catch(notifyError)} />
            </SettingRow>
          </Group>}
          {after.map((b) => b.node)}
          {needle && main && !apps.length && !services.length && !addApps.length && !addable.length && !extra.length && !mine.length && <EmptyState title={t('No matches')} />}
        </>
      )}
      {dialog === 'ask' && <AddCustomServer onClose={() => setDialog(null)} onBots={() => setDialog('mcp')} onCoding={() => { setDialog(null); openCodingServerDialog() }} />}
      {dialog === 'mcp' && <AddMcpDialog preset={preset ?? undefined} onClose={() => { setDialog(null); setPreset(null) }} onAdded={(id) => { setDialog(null); setPreset(null); load(); setOpen({ type: 'app', id }) }} />}
      {dialog === 'skill' && <AddSkillDialog onClose={() => setDialog(null)} onInstalled={() => { setDialog(null); load() }} />}
      {catalog.dialog}
      {reviewer}
    </>
  )
}
