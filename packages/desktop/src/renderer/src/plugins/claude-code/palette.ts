import type { CodeSession } from '@boathouse/protocol'
import { pickStartRepo } from '../../components/NewTabCoding'
import { emit, requestCodeComposer } from '../../lib/bus'
import type { PaletteAction, PaletteEnv } from '../../lib/pluginActions'
import { openAppNext } from '../../lib/tour'
import { frontSessionId } from './sessions/front'
import { codeApi } from './api'
import { tabApi } from './tab/api'
import { startHere } from './tab/SideChat'
import { canMoveAway, copyPr } from './sessions/actions'
import { threadLink } from './sessions/threadLink'
import { viewApi } from './tab/viewApi'
import { confirmAndRun } from './tab/runAction'

const SCRATCH = 'scratch' // the server's SCRATCH_REPO
const PR_URL = /^https?:\/\/\S+\/(pull|pulls|merge_requests|pullrequest|pull-requests)\/\d+/i
const copy = (text: string, done: string, env: PaletteEnv) => navigator.clipboard.writeText(text).then(() => env.toast(done)).catch(() => env.toast('Could not copy'))

/** Start the new-session box on `repoId` for the Bot that is open (else the first one). */
const startIn = (repoId: string) => (env: PaletteEnv) => {
  const bot = env.agentId ?? env.homeBotId
  if (!bot) return env.toast('Add a Bot first')
  pickStartRepo(repoId)
  env.select(bot); env.navigate('chat')
  requestCodeComposer(bot)
}

/** The section sits low on a page that loads in pieces: keep it in view until the page has settled. */
const showWhenDrawn = (selector: string, tries = 15): void => {
  setTimeout(() => { document.querySelector(selector)?.scrollIntoView(); if (tries > 1) showWhenDrawn(selector, tries - 1) }, 200)
}

/**
 * ⌘K coding commands (read each time ⌘K opens): a row per project ("New session in <project>", also under the "New session in…" submenu),
 * and, when a coding session is the open tab, its menu: copy ID / path / branch / chat link, restart the agent, pin, settle, link a pull request from the clipboard, ports.
 */
export async function paletteActions(): Promise<PaletteAction[]> {
  const picked = window.getSelection()?.toString().trim().slice(0, 4000) ?? '' // read now: opening the palette moves the selection into its box
  const cfg = await codeApi.config().catch(() => null)
  if (!cfg) return [] // no coding here (not the owner, or the plugin is off)
  const out: PaletteAction[] = []
  out.push({ id: 'cc-outside-mcp', label: 'Use Tabs in another app (MCP)', keywords: 'outside agents connect claude code codex cursor terminal mcp url token', run: (env) => { openAppNext('claude-code'); emit('apps:open'); env.navigate('settings:connections'); showWhenDrawn('[data-setting="coding.outside-agents"]') } })
  const repos = cfg.repos ?? []
  if (repos.length) out.push({ id: 'cc-new-in', label: 'New session in…', drill: 'New session in ', keywords: 'coding project start folder repo', run: () => undefined })
  for (const r of repos) out.push({ id: `cc-new-${r.id}`, label: `New session in ${r.label}`, detail: 'Project', keywords: 'coding start project folder repo', run: startIn(r.id) })
  out.push({ id: 'cc-new-scratch', label: 'New session without a project', keywords: 'coding scratch start', run: startIn(SCRATCH) })
  const sid = frontSessionId()
  if (!sid) return out
  const s: CodeSession | null = await codeApi.session(sid).catch(() => null)
  if (!s) return out
  const one = (id: string, label: string, run: PaletteAction['run'], keywords = ''): PaletteAction => ({ id: `cc-${id}`, label, detail: `Open session · ${s.title}`, keywords: `session thread ${keywords}`, run })
  out.push(
    one('copy-id', 'Copy session ID', (env) => copy(s.id, 'Session ID copied', env), 'copy id'),
    one('copy-path', 'Copy session path', (env) => copy(s.cwd, 'Path copied', env), 'copy folder directory'),
    ...(s.branch ? [one('copy-branch', 'Copy session branch', (env) => copy(s.branch!, 'Branch copied', env), 'copy git')] : []),
    one('copy-thread-link', 'Copy link to this session', (env) => copy(threadLink(s), 'Link copied', env), 'copy url share thread'),
    one('copy-link', 'Copy link to this chat', (env) => copy(`boathouse://chat/${s.agentId}`, 'Link copied', env), 'copy url share'),
    one('restart', 'Restart agent session', async (env) => { await codeApi.stop(s.id).catch(() => undefined); await codeApi.resume(s.id, true); env.toast('Restarting the agent') }, 'agent resume stop'),
    one('pin', s.pinnedAt ? 'Unpin session' : 'Pin session', async (env) => { await codeApi.pin(s.id, !s.pinnedAt); env.toast(s.pinnedAt ? 'Unpinned' : 'Pinned') }, 'pin favorite top'),
    one('settle', s.settledAt ? 'Unsettle session' : 'Settle session', async (env) => { await codeApi.settle(s.id, !s.settledAt); env.toast(s.settledAt ? 'Back in the list' : 'Settled') }, 'done archive finish'),
    one('link-pr', 'Link pull request from the clipboard', async (env) => {
      const url = (await navigator.clipboard.readText().catch(() => '')).trim()
      if (!PR_URL.test(url)) return env.toast('Copy a pull request link first')
      await tabApi.linkPr(s.id, url); env.toast('Pull request linked')
    }, 'pr github merge request attach'),
    ...(s.sideOf ? [] : [one('side', 'Ask in side chat…', () => emit('code:side', { text: picked ? `About this part of the session:\n\n"${picked}"\n\n` : '' }), 'side chat btw question ask selection')]),
    ...(s.scratch || s.peer ? [] : [one('new-here', `New session on ${s.branch ?? 'this worktree'}`, async (env) => { await startHere(s); env.toast('Started a session in this worktree') }, 'new thread worktree branch reuse existing')]),
    ...(canMoveAway(s) ? [one('continue-machine', 'Continue on another computer…', () => emit('code:continue', { id: s.id }), 'move machine computer host handoff transfer')] : []),
    one('link-pr-dialog', 'Link pull request to thread', () => emit('code:link-pr', { id: s.id }), 'pr github merge request attach unlink'),
    one('copy-pr', 'Copy pull request link', () => void copyPr(s.id, 'url'), 'copy pr url'),
    one('copy-pr-number', 'Copy pull request number', () => void copyPr(s.id, 'number'), 'copy pr'),
    one('ports', 'Show forwarded ports', () => emit('code:details'), 'ports servers localhost listening details'),
  )
  const acts = await viewApi.actions(s.id).catch(() => null)
  const live = new Set((acts?.live ?? []).map((l) => l.id))
  for (const a of acts?.actions ?? []) out.push(live.has(a.id)
    ? one(`action-${a.id}`, `Stop ${a.name}`, async () => { await viewApi.stopAction(s.id, a.id); emit('code:update', { sessionId: s.id }) }, 'project action script stop')
    : one(`action-${a.id}`, `Run ${a.name}`, (env) => void confirmAndRun(s, a, env.toast), 'project action script run'))
  return out
}
