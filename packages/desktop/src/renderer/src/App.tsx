import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { ChatStage } from './components/Stage'
import { PinnedWorkspaces } from './components/PinnedWorkspaces'
import { KeepAlive } from './components/KeepAlive'
import { OpenBox } from './components/OpenBox'
import { RecentSwitcher } from './components/RecentSwitcher'
import { TabSearch } from './components/TabSearch'
import { NewTabHarness } from './components/NewTabHarness'
import { Dock } from './components/Dock'
import { HaltedBanner } from './components/HaltedBanner'
import { ReconnectBanner, WorkspaceBanner } from './components/WorkspaceBanner'
import { RecoveryBanner } from './components/Recovery'
import { KeyNav } from './components/KeyNav'
import { emit } from './lib/bus'
import { connectionStep } from './lib/chatToasts'
import { dismissToast, showToast } from './lib/toast'
import { ShortcutHints } from './components/ShortcutHints'
import { Sidebar } from './components/Sidebar'
import { Omnibox } from './components/Omnibox'
import { AppProvider, useApp } from './context'
import { PluginPanels, PluginSyncGate } from './components/PluginSurfaces'
import { desktopPlugins } from './lib/pluginHost'
import { pluginDesktops } from './plugins/registry'
import { botColorOf, botStyle } from './lib/botColor'
import { POP_APP } from './lib/popScope'
import { clearHelp, useHelpLine } from './lib/helpme'
import { RailEdge, RailSheet } from './components/RailResizer'
import { initRail, toggleRail, useRailHidden } from './lib/railHidden'
import { useForwardedKeys } from './lib/forwardedKeys'
import { useMenuState } from './lib/menuState'
import { installTextReplace } from './lib/textReplace'
import { Icon } from './components/icons'
import { unreadTitle, useCodeUnread } from './lib/codeUnread'
import { BotWebHost } from './components/BotWebHost'
import { titleWithStatus, useThreadStatus } from './lib/screenReader'
import { EnvBadge } from './components/EnvBadge'
import { Avatar, Banner, ConfirmHost, Tip, EmptyState, MarkOnWater, Button } from './ui'
import { t } from '../../shared/i18n'
import { inactiveLook } from './lib/windowState'

function HelpNote() {
  const text = useHelpLine()
  const { view, page } = useApp()
  const skip = useRef(true)
  useEffect(() => { if (skip.current) { skip.current = false; return }; clearHelp() }, [view, page])
  if (!text) return null
  return <div className="help-line" role="status"><p>{text}</p></div>
}

const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })))
const BotEditor = lazy(() => import('./components/BotEditor').then((m) => ({ default: m.BotEditor })))
const Onboarding = lazy(() => import('./components/onboarding/Onboarding').then((m) => ({ default: m.Onboarding })))

initRail()
for (const d of pluginDesktops) desktopPlugins.add(d)
for (const d of pluginDesktops) desktopPlugins.setEnabled(d.id, true)

/** The sidebar toggle, always on the window row right after the traffic lights; amber dot when the sidebar is hidden and any Bot needs you. */
function RailReveal({ hidden }: { hidden: boolean }) {
  const { agents } = useApp()
  const needs = hidden ? agents.filter((a) => a.status === 'waiting').length : 0
  const verb = hidden ? 'Show' : 'Hide'
  return (
    <Tip label={`${verb} sidebar · ${/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+'}B`} side="bottom">
      <Button type="button" aria-label={needs ? `Show sidebar, ${needs} ${needs === 1 ? 'Bot needs' : 'Bots need'} you` : `${verb} sidebar`} onClick={() => toggleRail(true)} variant="ghost" className="rail-reveal icon">
        <Icon name="panel" />{needs > 0 && <span className="rail-reveal-dot" />}
      </Button>
    </Tip>
  )
}

/** A chat, session or tab window: one way back to the main window, where the sidebar's toggle sits in the main one. */
function PopDock() {
  if (!POP_APP) return null
  return <Button type="button" variant="ghost" size="sm" className="pop-dock" onClick={() => void window.desktop.dock?.(POP_APP as never).catch(() => {})}>{t('Return to main window')}</Button>
}

function Shell() {
  const { view, selected, selectedCrew, editor, setEditor, offline, authExpired, navigate } = useApp()
  const railOff = useRailHidden()
  useForwardedKeys()
  useMenuState()
  useEffect(() => installTextReplace(() => window.desktop?.textReplacements?.() ?? Promise.resolve([])), [])
  // NM-023: a file dropped where nothing takes it must not navigate the window (main would open it in another app); drop zones and the composer preventDefault first.
  useEffect(() => {
    const has = (e: DragEvent) => e.dataTransfer?.types.includes('Files')
    const over = (e: DragEvent) => { if (has(e) && !e.defaultPrevented) e.preventDefault() }
    const drop = (e: DragEvent) => { if (has(e) && !e.defaultPrevented) e.preventDefault() }
    window.addEventListener('dragover', over); window.addEventListener('drop', drop)
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('drop', drop) }
  }, [])
  useEffect(() => { if (POP_APP) document.documentElement.setAttribute('data-rail-hidden', '') }, []) // no sidebar in a chat, session or tab window
  const color = botColorOf(selected ?? undefined)
  const botVars = useMemo(() => botStyle(color), [color])
  // The OS window title (Mission Control, Cmd+Tab, Windows taskbar) follows the open Bot or crew.
  const chatName = view === 'chat' ? (selectedCrew?.name ?? selected?.name) : undefined
  const [codeUnread, setCodeUnread] = useState(0)
  useCodeUnread(POP_APP ? null : view, setCodeUnread) // a pop-out window leaves the badge to the main one
  const { settings } = useApp()
  const live = useThreadStatus()
  const srStatus = live && (selectedCrew ?? selected) && live.agentId === (selectedCrew ?? selected)!.id ? live.status : undefined
  useEffect(() => { document.title = unreadTitle(titleWithStatus(chatName ? `${chatName} - Tabs` : 'Tabs', chatName, srStatus, settings.screenReaderWindowTitle === true), codeUnread) }, [chatName, codeUnread, srStatus, settings.screenReaderWindowTitle]) // the title carries the unread coding sessions, and (Settings > Chat > Screen reader) the open chat's status
  // An unfocused window pauses every CSS animation (html.blurred in styles.css): idle avatars otherwise burn CPU and GPU in the background.
  // html.inactive (NM-005) is the look of a window that is not key: grey selection, grey accent controls, no focus ring, no blur. The capture tool's html[data-force-key] pins it either way without taking focus.
  useEffect(() => {
    const el = document.documentElement
    let key: boolean | undefined
    const set = () => {
      const away = document.hidden || !document.hasFocus() // hidden: minimized or covered, which can still hold focus
      el.classList.toggle('blurred', document.hidden || !document.hasFocus())
      el.classList.toggle('inactive', inactiveLook(document.hidden || (key === undefined && away), el.dataset.forceKey, key))
    }
    const off = window.desktop?.onWindowKey?.((k) => { key = k; set() })
    set()
    const mo = new MutationObserver(set); mo.observe(el, { attributes: true, attributeFilter: ['data-force-key'] })
    window.addEventListener('blur', set); window.addEventListener('focus', set); document.addEventListener('visibilitychange', set)
    return () => { off?.(); mo.disconnect(); window.removeEventListener('blur', set); window.removeEventListener('focus', set); document.removeEventListener('visibilitychange', set); el.classList.remove('blurred', 'inactive') }
  }, [])
  // The dropped connection is one live toast, not a banner: it stays while the stream is down, goes when it is back, and "Reconnected" shows once.
  const wasDown = useRef(false)
  useEffect(() => {
    const down = offline && !authExpired // an expired sign-in has its own banner
    const step = connectionStep(wasDown.current, down)
    if (step === 'down') showToast(t('Reconnecting…'), { id: 'connection', ms: 2_147_000_000 })
    else if (step === 'up') { dismissToast('connection'); showToast(t('Reconnected'), { id: 'connection-ok', ms: 2500 }) }
    wasDown.current = down
  }, [offline, authExpired])
  return (
    <div className="app" data-site={view === 'site' || undefined} data-offline={offline || undefined} style={botVars}>
      <a className="skip-link" href="#main" onClick={(e) => { e.preventDefault(); emit('focus-composer') }}>{t('Skip to chat')}</a>
      {!POP_APP && <EnvBadge />}
      <div id="a11y-live" className="sr-only" role="status" aria-live="polite" />
      <div className="window-row"><div id="top-rail-slot" />{POP_APP ? <PopDock /> : <RailReveal hidden={railOff} />}</div> {/* the toggle follows the rail in the DOM: Chromium resolves overlapping app regions in tree order, and the rail (drag) spans under the toggle, so before it the toggle was a dead zone to a real mouse (CDP clicks ignore app regions) */}
      <div className="app-body">
      {!POP_APP && <Sidebar />}
      {!POP_APP && <RailSheet />}
      {!POP_APP && <RailEdge />}
      <main className="main">
        <div className="main-drag" />
        {authExpired && <Banner kind="error" className="auth-expired-banner" retryLabel="Pair again" onRetry={() => navigate('settings:backends')}>{t('Sign-in expired. This computer was signed out of the server; pair it again to reconnect.')}</Banner>}
        <WorkspaceBanner />
        <ReconnectBanner />
        <HaltedBanner />
        <RecoveryBanner />
        <HelpNote />
        <PluginPanels slot="shell" />
        {/* ponytail: visited views stay mounted (hidden), the last 8 of them; lib/keepAlive.ts */}
        <KeepAlive active={view === 'settings' ? 'chat' : view} render={(v) => v === 'chat'
          ? (selectedCrew || selected
            ? <ChatStage />
            : (
              <EmptyState
                icon={<MarkOnWater size={72} />}
                title={t('No Bots')}
                action={<Button onClick={() => setEditor({})} variant="primary">{t('Create a Bot')}</Button>}
              />
            ))
          : null} />
        {view === 'settings' && <Suspense fallback={null}><Settings /></Suspense>}{/* a modal over the chat: the app stays behind it */}
        <PinnedWorkspaces />{/* every opened pinned site, kept mounted: a site is its own full-window workspace (view 'site') */}
        <BotWebHost />{/* here, not in the Stage: the Bot's pages are live webviews, and leaving the chat (Settings, Library) must not destroy them or drop main's open requests */}
      </main>
      </div>
      <Dock />
      {editor && <Suspense fallback={null}><BotEditor key={editor.agent?.id ?? 'new'} /></Suspense>}
      <Omnibox />
      <OpenBox />
      <RecentSwitcher />
      <TabSearch />
      <NewTabHarness />
      <PluginPanels slot="overlay" />
      <ShortcutHints />
      <KeyNav />
      <Suspense fallback={null}><Onboarding /></Suspense>
    </div>
  )
}

export function App() {
  return (
    <AppProvider>
      <PluginSyncGate><Shell /></PluginSyncGate>
      <ConfirmHost />
    </AppProvider>
  )
}
