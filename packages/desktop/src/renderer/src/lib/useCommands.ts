import { useEffect, useMemo, useState } from 'react'
import type { AppRow } from '@boathouse/protocol'
import { api, req } from '../api'
import { notifyError, useApp } from '../context'
import { emit } from './bus'
import { toggleRail } from './railHidden'
import { plural } from './crew'
import { desktopPlugins } from './pluginHost'
import { loadPaletteActions, type PaletteAction } from './pluginActions'
import { settingsEntries, SWITCH_BACKEND } from './palette'
import { moreEntries, rowsForMore } from './plugins'
import { useDesktopPlugins } from './useDesktopPlugins'
import { BOT_TEMPLATES } from './templates'
import { openAppNext } from './tour'
import { requestWorkflows } from './workflowsNav'
import { shortcutLabel } from './shortcuts'
import { useWebProfiles } from './webProfiles'
import { popOutFront } from './popFront'
import { closeItem } from './closeItem'
import { openItem, setLayout, stageGet, toggleStage, type Layout } from './stage'
import type { OCommand } from './omnibox'

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
const MOD = MAC ? '⌘' : 'Ctrl+'
const keys = (id: string) => { const l = shortcutLabel(id); return l ? `${MOD}${l}` : undefined }

/**
 * The app's commands (⌘K's `>` and the Open box / New tab's `>`): the list and what running one does. One registry for every box.
 * `textQ` is what follows the `>` (some commands read it). Data (setup state, apps, plugin actions) loads each time `open` turns true.
 */
export function useCommands(open: boolean, textQ: string): { commands: OCommand[]; run(c: OCommand): void } {
  const { agents, crews, routines, selected, navigate, select, setEditor, openBeside, openInLibrary, devMode, refreshAgents, halted, stopAll, resume, toast, settings, patchSettings } = useApp()
  const webProfiles = useWebProfiles()
  const [resumeSetup, setResumeSetup] = useState(false)
  const [pluginRows, setPluginRows] = useState<AppRow[]>([])
  const [plug, setPlug] = useState<PaletteAction[]>([])
  const plugins = useDesktopPlugins()
  useEffect(() => {
    if (!open) return
    setResumeSetup(false)
    let dead = false
    api.onboarding().then((s) => { if (!dead) setResumeSetup(!s.done) }).catch(() => {})
    api.apps().then((r) => { if (!dead) setPluginRows(r) }).catch(() => {})
    void loadPaletteActions().then((a) => { if (!dead) setPlug(a) }).catch(() => {})
    return () => { dead = true }
  }, [open])
  const commands = useMemo<OCommand[]>(() => {
    if (!open) return []
    const out: OCommand[] = []
    const add = (id: string, label: string, run: string, o: Partial<OCommand> = {}) => out.push({ id, label, run, ...o })
    if (resumeSetup) add('resume-setup', 'Resume setup', 'resume-setup')
    add('new-bot', 'New bot', 'new-bot', { create: true, keywords: 'create bot agent' })
    add('new-crew', 'New crew', 'new-crew', { create: true, keywords: 'create team' })
    add('new-routine', 'New routine', 'new-routine', { create: true, keywords: 'create schedule job' })
    if (window.desktop.openFile) add('open-file', 'Open file…', 'open-file', { keywords: 'html page disk' })
    add('new-note', 'New note', 'new-note', { create: true, shortcut: keys('newnote'), keywords: 'create file' })
    add('start-task', 'Start a task', 'start-task', { always: true })
    if (selected) add('edit', `Edit ${selected.name}`, 'edit')
    if (pluginRows.some((r) => r.id === 'selfimprove' && r.enabledGlobally)) add('copy-ideas', 'Copy improvement ideas as prompt', 'copy-ideas')
    add('waiting', 'Waiting for you', 'waiting', { keywords: 'approvals pending asks needs you' }) // the list's other door: Window > Waiting for You (the rail foot has no bell)
    add('go-files', 'Go to Files', 'library', { keywords: 'library' })
    if (plugins.enabled.includes('voice') && window.desktop.talk) add('talk', 'Hands-free voice', 'talk', { keywords: 'talk call speak voice conversation microphone wake hey tabby push to talk' })
    const front = stageGet(), fi = front.items.find((i) => i.id === front.current)
    if (fi?.kind === 'code' || fi?.kind === 'codeview') { // a coding session is in front: its file search and content search
      add('code-find-file', 'Go to file…', 'code-finder:file', { keywords: 'open file quick open fuzzy path coding session', shortcut: `${MOD}P` })
      add('code-find-text', 'Search in files…', 'code-finder:text', { keywords: 'find text grep content project coding session', shortcut: `${MOD}⇧F` })
    }
    add('browser', "Open the Bot's browser", 'browser', { keywords: 'web site chrome' })
    add('new-private-tab', 'New private tab', 'new-tab:private', { keywords: 'incognito profile browse' })
    for (const p of webProfiles.list) add(`new-tab-${p.id}`, `New tab in ${p.name}`, `new-tab:${p.id}`, { keywords: 'profile browse' })
    if (window.desktop.popOut) {
      add('pop-out', 'Open in its own window', 'pop-out', { shortcut: keys('popout'), keywords: 'pop out detach separate window tab chat session' })
      add('new-window', 'New window', 'new-window', { shortcut: keys('newwindow'), keywords: 'browser' })
      add('new-private-window', 'New private window', 'new-window:private', { shortcut: keys('privatewindow'), keywords: 'incognito browser' })
    }
    add('preview', 'Open preview…', 'preview', { keywords: 'localhost server dev site' })
    add('toggle-sidebar', 'Toggle sidebar', 'toggle-rail', { keywords: 'hide show rail', shortcut: `${MOD}B` })
    add('toggle-panel', 'Chat only (hide the tabs) and back', 'toggle-panel', { keywords: 'stage tabs side close open panel hide' })
    add('layout-chat', 'Layout: Chat only', 'layout:hidden', { keywords: 'stage tabs hide panel', shortcut: `${MOD}U` })
    add('layout-split', 'Layout: Split', 'layout:split', { keywords: 'stage tabs panel', shortcut: `${MOD}I` })
    add('layout-full', 'Layout: Full', 'layout:full', { keywords: 'fullscreen expand stage tabs panel', shortcut: `${MOD}O` })
    add('panel-side', 'Switch panel side', 'panel-side', { keywords: 'stage left right move swap layout' })
    if (window.desktop.listBackends) add(SWITCH_BACKEND.id, SWITCH_BACKEND.label, SWITCH_BACKEND.run, { keywords: SWITCH_BACKEND.keywords })
    if (settings.workflowsEnabled === true) add('open-workflows', 'Open workflows', 'open-workflows', { keywords: 'durable runs needs you definitions labs automation' })
    add('shortcuts', 'Keyboard shortcuts', 'shortcuts', { shortcut: '?' })
    for (const t of BOT_TEMPLATES) add(`tpl-${t.id}`, `Template: ${t.label}`, `template:${t.id}`, { create: true, keywords: 'template new bot' })
    for (const a of plug) add(`plug-${a.id}`, a.label, `plugin:${a.id}`, { ...(a.detail ? { detail: a.detail } : {}), ...(a.keywords ? { keywords: a.keywords } : {}), ...(a.drill ? { drill: a.drill } : {}) })
    add('stop-all', halted ? 'Resume Bots' : 'Stop all Bots', halted ? 'resume-all' : 'stop-all', { strict: true })
    for (const r of routines.filter((x) => x.state !== 'done')) add(`routine-toggle-${r.id}`, `${r.state === 'active' ? 'Pause' : 'Resume'} ${r.name}`, `routine-toggle:${r.id}`)
    // Plugin app pages (Memory, installed apps) and the Routines page.
    for (const m of moreEntries(rowsForMore(pluginRows, desktopPlugins.ids(), plugins.enabled), textQ, devMode, plugins.more, devMode)) {
      if (m.id === 'new-bot' || m.id === 'new-crew' || m.id === 'new-routine') continue
      add(`more-${m.id}`, m.label, `more:${m.id}`, { detail: m.pluginId ? 'App' : undefined })
    }
    for (const s of settingsEntries(devMode)) add(`set-${s.id}`, s.label, `settings:${s.id}`, s.id === 'general' ? { shortcut: keys('settings') } : {})
    for (const c of crews.crews) add(`crew-${c.id}`, c.name, `crew:${c.id}`, { detail: `Crew · ${plural(c.memberIds.length, 'Bot')}` })
    // Archived or hidden Bots come back when picked, but only once the query names them.
    if (textQ) for (const a of agents.filter((x) => x.archived || x.hidden)) add(`restore-${a.id}`, a.name, `restore:${a.id}`, { detail: a.archived ? 'Archived' : 'Hidden' })
    return out
  }, [open, resumeSetup, pluginRows, plug, plugins.enabled, plugins.more, selected, routines, crews.crews, agents, halted, devMode, textQ, webProfiles, settings.workflowsEnabled])
  const run = (c: OCommand) => {
    const cmd = c.run
    const anyBot = selected ?? agents.find((a) => !a.archived)
    if (cmd === 'new-bot') setEditor({})
    else if (cmd === 'new-crew') emit('new-crew')
    else if (cmd === 'waiting') setTimeout(() => emit('open-waiting'), 0) // after the palette has closed
    else if (cmd === 'talk') { if (anyBot) { select(anyBot.id); navigate('chat'); emit('talk:toggle', anyBot.id) } }
    else if (cmd === 'open-file') void window.desktop.openFile?.()
    else if (cmd === 'new-routine' || cmd === 'more:routines') navigate('settings:bots')
    else if (cmd === 'new-note') {
      if (anyBot) api.saveToLibrary({ agentId: anyBot.id, text: '# Untitled note\n\n', format: 'md', name: 'Untitled note' }).then((f) => openInLibrary({ type: 'file', id: f.id, title: f.name, version: f.version, kind: f.kind }, anyBot.id)).catch(notifyError)
    }
    else if (cmd.startsWith('more:')) {
      const m = moreEntries(rowsForMore(pluginRows, desktopPlugins.ids(), plugins.enabled), textQ, devMode, plugins.more, devMode).find((x) => `more:${x.id}` === cmd)
      if (m?.to) navigate(m.to)
      else if (m?.pluginId) { openAppNext(m.pluginId); emit('apps:open'); navigate('apps') }
    }
    else if (cmd.startsWith('settings:')) navigate(cmd)
    else if (cmd.startsWith('crew:')) select(cmd.slice(5))
    else if (cmd.startsWith('restore:')) {
      const b = agents.find((a) => a.id === cmd.slice(8))
      if (b) void (b.archived ? api.archiveAgent(b.id, false) : api.updateAgent(b.id, { hidden: false })).then(() => refreshAgents()).then(() => select(b.id)).catch(notifyError)
    }
    else if (cmd.startsWith('new-tab:')) setTimeout(() => emit('new-tab', { profile: cmd.slice(8) }), 0) // after the palette has closed
    else if (cmd === 'new-window' || cmd === 'new-window:private') setTimeout(() => emit('new-window', { private: cmd.endsWith(':private') }), 0)
    else if (cmd === 'pop-out') { const st = stageGet(); setTimeout(() => popOutFront(st.items.find((i) => i.id === st.current), selected, (id) => void closeItem(id, { agents, toast }).catch(notifyError)), 0) } // after the palette has closed
    else if (cmd === 'resume-setup') emit('resume-setup')
    else if (cmd === 'stop-all') void stopAll().catch(notifyError)
    else if (cmd === 'resume-all') void resume().catch(notifyError)
    else if (cmd === 'browser') { if (anyBot) { openItem({ kind: 'browser', ref: anyBot.id, botId: anyBot.id, title: 'Browser' }); select(anyBot.id) } }
    else if (cmd === 'toggle-panel') toggleStage()
    else if (cmd === 'panel-side') void patchSettings({ stageSide: settings.stageSide === 'left' ? 'right' : 'left' }).catch(notifyError).finally(() => setTimeout(() => emit('focus-composer'), 60)) // the palette closes onto nothing: put focus back in the chat // same setter as Settings > Panel side; unset means right
    else if (cmd.startsWith('layout:')) setLayout(cmd.slice(7) as Layout)
    else if (cmd.startsWith('code-finder:')) setTimeout(() => emit('code:finder', { mode: cmd.slice(12) }), 0) // after the palette has closed
    else if (cmd === 'open-workflows') { requestWorkflows(); navigate('settings:labs') }
    else if (cmd === 'shortcuts') emit('cheatsheet')
    else if (cmd === 'toggle-rail') toggleRail(true)
    else if (cmd.startsWith('template:')) {
      const t = BOT_TEMPLATES.find((x) => x.id === cmd.slice(9))
      if (t) void api.createAgent(t.input).then((a) => { void refreshAgents(); select(a.id) }).catch(notifyError)
    }
    else if (cmd.startsWith('routine-toggle:')) { const id = cmd.slice(15); const r = routines.find((x) => x.id === id); if (r) void api.setRoutinePaused(id, r.state === 'active').catch(notifyError) }
    else if (cmd.startsWith('plugin:')) { const a = plug.find((x) => x.id === cmd.slice(7)); if (a) void Promise.resolve(a.run({ agentId: selected?.id, homeBotId: anyBot?.id, select, navigate, openBeside, toast, settings, patchSettings })).catch(notifyError) }
    else if (cmd === 'copy-ideas') void req<{ prompt: string }>('GET', '/api/selfimprove/prompt').then((r) => navigator.clipboard.writeText(r.prompt || 'No open improvement ideas.')).catch(() => {})
    else if (cmd === 'edit' && selected) setEditor({ agent: selected })
    else if (cmd === 'start-task') { if (anyBot) select(anyBot.id); navigate('chat'); emit('prefill', textQ) }
    else navigate(cmd)
  }
  return { commands, run }
}
