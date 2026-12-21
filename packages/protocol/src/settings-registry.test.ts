import assert from 'node:assert/strict'
import { test } from 'node:test'
import { REMOVED_SETTINGS, SETTINGS_REGISTRY, searchRemoved, SETTINGS_SURFACES, SURFACES, entriesFor, searchSettings, settingsEntry } from './index.js'

const PAGES = ['general', 'appearance', 'chat', 'backends', 'models', 'tools', 'safety', 'connections', 'integrations', 'shortcuts', 'voice', 'snapshots', 'archive', 'advanced', 'labs', 'about', 'advanced/tuning', 'advanced/engines', 'advanced/server']
const BOT_TABS = ['bot/model', 'bot/permissions', 'bot/memory', 'bot/routines', 'bot/spending', 'bot/computer']

test('registry ids are unique, dotted, and name a real Settings page', () => {
  const ids = SETTINGS_REGISTRY.map((x) => x.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const x of SETTINGS_REGISTRY) {
    assert.match(x.id, /^[a-z]+\.[a-z0-9._-]+$/i, x.id)
    assert.ok(PAGES.includes(x.section) || BOT_TABS.includes(x.section), `${x.id} -> ${x.section}`)
    assert.equal(x.section, x.target)
    assert.ok(x.platforms.includes('mac'), x.id)
  }
})

test('dev pages hold only dev rows; the surface list matches the protocol', () => {
  for (const s of PAGES.filter((p) => p.startsWith('advanced/') )) for (const x of entriesFor(s)) assert.equal(x.tier, 'dev', x.id)
  assert.ok(entriesFor('advanced/tuning').length > 5)
  assert.deepEqual(SETTINGS_SURFACES.map(([s]) => s), SURFACES)
})

test('search finds rows by label, keyword and retired name; unknown ids are undefined', () => {
  assert.equal(settingsEntry('general.dev-mode')?.label, 'Dev mode')
  assert.equal(settingsEntry('nope'), undefined)
  assert.equal(searchSettings('tweaker')[0]?.id, 'general.dev-mode')
  assert.equal(searchSettings('open voice shortcut')[0]?.id, 'shortcuts.quick')
  assert.ok(searchSettings('providers').some((x) => x.id === 'models.providers'))
  assert.deepEqual(searchSettings('   '), [])
  assert.deepEqual(searchSettings('zzzzqq'), [])
})

test('everyday model rows are Default, the Bot\'s own model and Background; backup and spoken-reply models are gone', () => {
  const tier = (id: string) => settingsEntry(id)?.tier
  assert.deepEqual(['models.default', 'models.reviewer', 'models.per-bot'].map(tier), ['everyday', 'everyday', 'everyday'])
  assert.equal(settingsEntry('models.per-bot')?.section, 'bot/model')
  assert.deepEqual(['models.fallback', 'voice.model'].map(tier), [undefined, undefined]) // removed rows
  assert.equal(settingsEntry('models.reviewer')?.key, 'reviewerModel') // saved values keep working
})

test('the five pages: moved rows point at the Bot, merged rows are found under the surviving row', () => {
  for (const id of ['routines.list', 'insight.jobs', 'routines.recovery', 'routines.proactive']) assert.equal(settingsEntry(id)?.section, 'bot/routines', id)
  for (const id of ['memory.search', 'memory.this-bot', 'memory.shared', 'memory.corrections']) assert.equal(settingsEntry(id)?.section, 'bot/memory', id)
  for (const id of ['autonomy.standing', 'autonomy.skip-permissions', 'apps.used-by']) assert.equal(settingsEntry(id)?.section, 'bot/permissions', id)
  // the merged rows are gone as rows but their names still find the row they went into
  for (const [q, into] of [['logins', 'general.browser-shared'], ['phone notifications', 'general.notifications'], ['briefings', 'apps.view.meetings'], ['pair a phone', 'devices.paired'], ['spend by model', 'usage.details'], ['check every', 'routines.proactive'], ['search destination', 'general.search-engine']] as const) {
    assert.equal(settingsEntry(q.replace(/ /g, '-')), undefined)
    assert.ok(searchSettings(q).some((x) => x.id === into), `${q} -> ${into}`)
  }
  for (const id of ['general.logins', 'usage.range', 'apps.notify', 'voice.dictate-ax', 'activity.bot-messages', 'memory.bot']) assert.equal(settingsEntry(id), undefined, id)
})

test('removed settings are not rows, but search says where they went', () => {
  for (const id of ['appearance.corner-radius', 'appearance.avatar', 'models.fallback', 'voice.model', 'autonomy.waiting', 'routines.proactive-schema', 'general.notch', 'limits.max-steps', 'limits.bot-hourly']) assert.equal(settingsEntry(id), undefined, id)
  assert.equal(searchRemoved('radius')[0]?.where, 'Removed: one fixed look')
  assert.ok(searchRemoved('backup model').length > 0)
  assert.equal(searchRemoved('notch')[0]?.where.startsWith('Removed: the notch pill was cut'), true)
  assert.deepEqual(searchRemoved('zzzzqq'), [])
  assert.deepEqual(searchRemoved('grok'), []) // Grok is a coding engine now: a search finds its rows, not the removed-agents note
  assert.ok(searchSettings('grok').some((x) => x.id === 'models.grok') && searchSettings('grok').some((x) => x.id === 'models.coding-engine'))
  assert.ok(searchSettings('coding model').some((x) => x.id === 'models.per-bot-coding-model'))
  assert.ok(searchRemoved('opencode').length > 0)
  assert.ok(REMOVED_SETTINGS.length >= 10)
  // 145 rows survived the cuts (185 before, minus 20 removed and 21 merged); the OpenCode engine, model-page and per-provider rows since then make 150, and two more since: Get started (#961) and browser site permissions (#931)
  assert.equal(SETTINGS_REGISTRY.length, 361) // 361 with the two Integrations rows (INT-5a); 359 with the Cursor and Grok environment rows (BG-DL, +2) and one row that merged from build (357 before them; 356 with C1 host tokens row (+1); 355 with C8's Live call transcription row; 354 with C4's seven rows; 347 with C6's two Memory Saver rows; 345 with C3's Composer context and per-project Response streaming rows; 343 with P130's Language row; 342 with P81's Load balancing row; 340: P117's 1Password accounts row (+1); 339 with P82's Workflows row; 337 with P86's two Labs rows (MCP gateway, agent MCP servers);  335 with P79's two Issues rows (accounts, places); 333 with P78's SSH environments row; 332 with P69's two home rows; 330 with the Cursor SDK card (P101); 329 with P116's two Usage rows; 327 with P125's five Talk mode rows; 322 with P124's six Voice rows (Apple speech language, audio restart, Dictate anywhere and shortcut, Instant commands and search); 316 with P129's two Appearance rows; 314 with P75's six update rows; 308 with P118's nine Diagnostics rows (resource monitor, host, timeline, tree, operations, OTLP section, three endpoints); 299 with P90's two screen-recording rows; 297 with P128's Custom themes row; 296 with P73 (five rows); 291 with P111's rich-composer row; 290 with the three Browser rows of P56 rest; 287 with the P89 Auto-show floating preview row; 286 with P127's Light theme and Dark theme rows; 284 with the Passkeys status row (P52); 283 with P94's bookmarks-bar row and other merged rows; 282 // 282 with P94's bookmarks-bar row; 281 with the file-wrap row (P46 rest); 279 (two more rows on build than the 260 line) with P68's 17 display, typography and screen-reader rows; 260 with the About tabs command and Database space rows (P64); 258 with the Profiles row (P87) and rows other packages added; 251 before the six Voice rows; 251 with P114 two thread-tag rows; 244 with the five worktree cleanup rows; 239 with the proactive-panels row (P103); 238 with P61's two link rows; 235 after merging origin/build with the review-guide row (P40 rest); 226 with the review-guide row (P40 rest);  225 with the 16 P40 rows; 209 with the six P15 rows; 203 with P43's Hidden skills row and  the writer-model and branch-naming rows (P11) and other packages' rows; 187 with P16's Ctrl+Tab row; 186 with the six P08 diff rows; 180 with the hold-to-quit row (P07); was 176: 176 with P06b +4; 172 with // 172 with the six P23 coding model rows (picker, effort display, fallback, limits, compaction, auto-compact); 166 with the Other agents card back (P99) and one row the base count missed; 164 with the three P14 coding rows (notify-how, notify-toast, row-layout) and other packages' rows; 159 with the two pause-when-locked / low-power rows (P01) and the rows other packages added; 153 with the four P06 chat rows (send shortcut, tool-call filter, response streaming, large paste); 145 before the About rows (S1b); 144 with the Liquid Glass rows (S1a added one); 142 before the Liquid Glass and Glass opacity rows; 140 before the Grok card and Bot coding model rows; 139 before the Cursor row; 138 before the Bot and coding tool-call rows split; 137 before the Bot tabs open on row; 136 before the Show Bot names row; 135 before the Show tool calls row; 142 before the seven limits.* rows left (agent-loop and crew number knobs); 140 before the Recommended group (apps.recommended); 141 before the custom provider row left (models.custom-providers); 147 before the OpenCode, Cursor and ACP rows left (-5); 161 before voice was archived (-16 voice.* rows, +2 shortcuts.*, voice.notch became general.notch); 162 before the unbuilt default-browser row left (general.browser-default);  159 before the per-engine account groups (models.accounts.*); 158 before the Cursor card (models.cursor); 157 before the Codex view (apps.view.codex-cli); 156 before the engine accounts card (models.engine-accounts); 155 before coding.notify; 154 before coding.global-setup; 153 before the Other agents card (models.acp-agents); was 150 before the three worktree rows (coding.*); was 149 before the Codex status card (models.codex); was 151 before Needs attention left General and the Chrome connection page row (apps.view.chromectl) went with the extension
  assert.equal(SETTINGS_REGISTRY.filter((x) => x.tier !== 'dev' && !x.section.startsWith('bot/') && !x.section.startsWith('advanced/')).length, 293) // 293 with the two Integrations rows (INT-5a); 291 with the Cursor and Grok environment rows (BG-DL, +2) and one row that merged from build; 288 with C1 host tokens row (+1); 287 with C8's Live call transcription row; 286 with C4's seven rows; 279 with C6's two Memory Saver rows; 277 with C3's two rows; 275 with P130's Language row; 274 with P81's Load balancing row; 272: P117's 1Password accounts row (+1); 271 with P82's Workflows row; 269 with P86's two Labs rows;  267 with P79's two Issues rows; 265 with P78's SSH environments row; 264 with P69's two home rows; 262 with the Cursor SDK card (P101); 261 with P116's two Usage rows; 259 with P125's five Talk mode rows; 254 with P124's six Voice rows; 248 with P129's two Appearance rows; 246 with P75's six update rows; 240 with P90's two screen-recording rows; 238 with P128's Custom themes row; 237 with P73 (provider-check); 236 with P111's rich-composer row; 235 with the three Browser rows of P56 rest; 232 with the P89 row; 231 with P127's two rows; 229 with the Passkeys status row (P52); 228 with P94's bookmarks-bar row and other merged rows; 227 // 227 with P94's bookmarks-bar row; 226 with the file-wrap row (P46 rest); 224 (two more rows on build than the 205 line) with P68's 17 rows; 205 with the About tabs command and Database space rows (P64); 203 with the Profiles row (P87) and rows other packages added; 196 before the six Voice rows; 196 with P114 two thread-tag rows; 183 before the proactive-panels row (P103); 183 with P61's two rows; 180 after merging origin/build; 171 with the review-guide row (P40 rest); 170 with the 16 P40 rows; 154 with the six P15 rows; 148 with P43's Hidden skills row and  the writer-model and branch-naming rows (P11) and other packages' rows; 131 with the six P08 diff rows; 125 with the hold-to-quit row (P07); was 121: 121 with P06b +4; 117 with // 117 with the six P23 rows; 111 with the Other agents card back (P99); 109 with the three P14 rows and others; 104 with the two P01 power rows and rows other packages added; 98 with the P06 chat rows; 90 before the About rows (S1b); 89 with the Liquid Glass rows and S1a; 87 before the Liquid Glass rows; 86 before the Grok card; 85 before the Cursor row; 84 before the Bot and coding tool-call rows split; 83 before the Bot tabs open on row; 82 before the Show Bot names row; 81 before the Show tool calls row; 78 after where-it-runs and permission rows left Dev mode (#1290), +1 Recommended group, +1 Backends; 59 before the Recommended group; 66 before the notch row and the OpenCode, Cursor and ACP rows left; 67 before activity.feed became dev (it only renders with Dev mode on); 74 before voice was archived; 75 before general.browser-default left;  72 before them; 71 before the Cursor card; 70 before the Codex view; 69 before the engine accounts card; 68 before coding.notify; 67 before coding.global-setup; 66 before the Other agents card; was 63 before the three worktree rows; was 64 before Needs attention left General and the Chrome connection page; apps.search went when the Connections list took the Settings search box;  was 63 before Get started and browser site permissions; was 60: Main and Background model rows, per-provider defaults, the OpenCode engine
})
