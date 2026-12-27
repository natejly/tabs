import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SETTINGS_REGISTRY, settingsEntry } from '@boathouse/protocol'
import { ALIASES, botTabOf, currentSettingsPage, settingsPage, settingsRow, visibleSettingsPages } from '../renderer/src/lib/nav'

/** The page ids Settings had before the December 2026 rebuild. Notifications, pinned links, chat cards and saved selections hold them. */
const OLD_PAGES = ['general', 'appearance', 'chat', 'browser', 'backends', 'models', 'coding', 'usage', 'safety', 'connections', 'shortcuts', 'voice', 'snapshots', 'archive', 'advanced', 'labs', 'about', 'advanced/tuning', 'advanced/engines', 'advanced/server']

/** Every row the rebuild moved: old page, new page, row ids. */
const MOVED: [from: string, to: string, rows: string][] = [
  ['general', 'notifications', 'general.notifications general.quiet-hours general.phone-setup'],
  ['browser', 'data', 'general.browser-artifacts-days'],
  ['chat', 'coding/sessions', 'chat.subagent-click appearance.composer-context'],
  ['chat', 'connections', 'chat.hidden-skills'],
  ['appearance', 'coding/view', 'appearance.code-word-wrap'],
  ['advanced', 'data', 'about.database about.old-tools apps.memory-io computer.unused-storage'],
  ['connections', 'data', 'apps.library-backup apps.cloud'],
  ['safety', 'data', 'apps.view.backup'],
  ['coding', 'coding/sessions', 'models.coding-limits models.coding-handoff models.coding-fallback models.coding-autocompact models.coding-suggest models.coding-compaction models.coding-effort-display coding.permission-default coding.scope coding.default-model coding.default-workspace coding.row-layout coding.session-sort coding.auto-settle-days coding.auto-settle-merge coding.auto-settle-keep-prs coding.snooze-presets coding.sessions-layout coding.project-order coding.project-grouping coding.thread-groups coding.hide-tagged-threads coding.hidden-thread-tags coding.proactive-panels'],
  ['coding', 'appearance', 'models.terminal-font-size'],
  ['coding', 'coding/view', 'models.terminal-confirm-close models.terminal-screen-reader coding.diff-layout coding.file-wrap coding.diff-wrap coding.diff-whitespace coding.diff-context coding.diff-hide-tests coding.diff-colorblind'],
  ['advanced', 'general', 'health.gate-scripts health.hold-webhooks health.webhooks'],
  ['advanced', 'coding/sessions', 'health.agent-schedules'],
  ['coding', 'coding/git', 'coding.branch-prefix coding.worktree-location coding.worktree-cleanup coding.worktree-delete coding.cleanup coding.cleanup-repo coding.cleanup-now coding.clone-host-folders coding.auto-pull coding.fetch-interval coding.commit-style coding.writer-model coding.branch-naming pulls.merge-method pulls.routing issues.accounts issues.places coding.submodules coding.fast-worktree coding.pr-templates coding.agent-credits coding.review-guide sourcecontrol.tokens'],
  ['coding', 'data', 'coding.retention'],
  ['coding', 'notifications', 'coding.notify coding.notify-how coding.report-to'],
]

test('every page id from before the rebuild still opens its own page', () => {
  for (const p of OLD_PAGES) assert.equal(settingsPage(`settings:${p}`), p)
  const dev = visibleSettingsPages(true), plain = visibleSettingsPages(false)
  for (const p of OLD_PAGES.filter((x) => x !== 'snapshots')) { // Mac only
    assert.equal(currentSettingsPage(p, dev), p)
    assert.equal(currentSettingsPage(p, plain), p.startsWith('advanced/') ? 'general' : p)
  }
  for (const [old, now] of Object.entries(ALIASES)) assert.equal(settingsPage(`settings:${old}`), now)
  for (const b of ['bots', 'memory']) assert.ok(botTabOf(`settings:${b}`), b) // these belong to a Bot
})

test('an old link to a row that moved opens the page the row is on now', () => {
  for (const [from, to, rows] of MOVED) for (const id of rows.split(' ')) {
    const link = `settings:${from}#${id}`
    assert.equal(settingsRow(link), id)
    assert.equal(settingsEntry(id)?.section, to, `${id} moved again: change its line above`)
    assert.equal(settingsPage(link), to, link)
  }
})

test('a link to any row opens its page, whichever page the link names; an unknown row leaves the page alone', () => {
  for (const x of SETTINGS_REGISTRY.filter((e) => !e.section.startsWith('bot/'))) for (const p of ['general', 'coding', 'tools']) assert.equal(settingsPage(`settings:${p}#${x.id}`), x.section, x.id)
  assert.equal(settingsPage('settings:models#no.such-row'), 'models')
  assert.equal(settingsPage('settings:nope#no.such-row'), null)
})
